import { createHash } from 'node:crypto'

import type {
  CompleteConnectionResult,
  ConnectorStreamEvent,
  ExecuteStreamingRequest,
  RefreshHealthResult,
  StartConnectionResult,
  SupplierConnector,
} from './supplier-connector'

type MockSupplierConnectorOptions = Readonly<{
  streamEvents?: readonly ConnectorStreamEvent[]
  connectionNonce?: string
}>

const defaultStreamEvents: readonly ConnectorStreamEvent[] = Object.freeze([
  Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-25T00:00:00.000Z', upstreamRequestId: 'mock-upstream-request' }),
  Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-25T00:00:00.005Z', delta: 'mock response' }),
  Object.freeze({
    type: 'usage_received' as const,
    occurredAt: '2026-04-25T00:00:00.007Z',
    usage: Object.freeze({ inputTokens: 0, outputTokens: 0, billableUnits: 0 }),
  }),
  Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-25T00:00:00.010Z' }),
])

function copyUsageSnapshot(usage: Readonly<{ inputTokens: number; outputTokens: number; billableUnits: number }>): Readonly<{
  inputTokens: number
  outputTokens: number
  billableUnits: number
}> {
  return Object.freeze({
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    billableUnits: usage.billableUnits,
  })
}

function copyStreamEventSnapshot(event: ConnectorStreamEvent): ConnectorStreamEvent {
  switch (event.type) {
    case 'first_token':
      return Object.freeze({
        type: 'first_token',
        occurredAt: event.occurredAt,
        upstreamRequestId: event.upstreamRequestId,
      })
    case 'chunk':
      return Object.freeze({
        type: 'chunk',
        occurredAt: event.occurredAt,
        delta: event.delta,
      })
    case 'tool_call_delta':
      return Object.freeze({
        type: 'tool_call_delta',
        occurredAt: event.occurredAt,
        toolCallDelta: Object.freeze({
          index: event.toolCallDelta.index,
          ...(event.toolCallDelta.id ? { id: event.toolCallDelta.id } : {}),
          ...(event.toolCallDelta.type ? { type: event.toolCallDelta.type } : {}),
          ...(event.toolCallDelta.function
            ? {
                function: Object.freeze({
                  ...(event.toolCallDelta.function.name ? { name: event.toolCallDelta.function.name } : {}),
                  ...(typeof event.toolCallDelta.function.arguments === 'string' ? { arguments: event.toolCallDelta.function.arguments } : {}),
                }),
              }
            : {}),
        }),
      })
    case 'usage_received':
      return Object.freeze({
        type: 'usage_received',
        occurredAt: event.occurredAt,
        usage: copyUsageSnapshot(event.usage),
      })
    case 'upstream_failed':
      return Object.freeze({
        type: 'upstream_failed',
        occurredAt: event.occurredAt,
        retryable: event.retryable,
        afterFirstToken: event.afterFirstToken,
        failureCode: event.failureCode,
        safeMessage: event.safeMessage,
      })
    case 'completed':
      return Object.freeze({
        type: 'completed',
        occurredAt: event.occurredAt,
      })
    default: {
      const _exhaustiveEventType: never = event
      void _exhaustiveEventType
      throw new Error('unsupported_connector_stream_event')
    }
  }
}

function createStableRefToken(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16)
}

function createStartRefToken(request: Readonly<{ supplierUserId: string; provider: string }>, connectionNonce: string): string {
  return createStableRefToken(`${request.supplierUserId}|${request.provider}|${connectionNonce}`)
}

function createCompletionRefToken(request: Readonly<{ supplierUserId: string; provider: string; connectorSessionRef: string }>): string {
  return createStableRefToken(`${request.supplierUserId}|${request.provider}|${request.connectorSessionRef}`)
}

export function createMockSupplierConnector(options: MockSupplierConnectorOptions = Object.freeze({})): SupplierConnector {
  const streamEvents = Object.freeze((options.streamEvents ?? defaultStreamEvents).map((event) => copyStreamEventSnapshot(event)))
  const connectionNonce = options.connectionNonce ?? 'default'

  return Object.freeze({
    startConnection: async (request): Promise<StartConnectionResult> => {
      const startRefToken = createStartRefToken(request, connectionNonce)

      return Object.freeze({
        status: 'started' as const,
        connectorType: 'mock' as const,
        provider: request.provider,
        authorizationUrl: `http://localhost:3010/mock/cliproxy/connect/${request.provider}`,
        connectorSessionRef: `mock-session:${startRefToken}`,
        expiresAt: '2099-01-01T00:15:00.000Z',
      })
    },
    completeConnection: async (request): Promise<CompleteConnectionResult> => {
      const completionRefToken = createCompletionRefToken(request)

      return Object.freeze({
        status: 'connected' as const,
        provider: request.provider,
        connectorType: 'cliproxy_sidecar' as const,
        connectorAccountRef: `mock-account:${completionRefToken}`,
        encryptedCredentialRef: `mock-credential-ref:${completionRefToken}`,
        accountLabel: 'Mock authorized account',
        connectedAt: '2026-04-25T00:00:00.000Z',
        planTier: null,
      })
    },
    refreshHealth: async (): Promise<RefreshHealthResult> =>
      Object.freeze({
        status: 'checked' as const,
        healthState: 'healthy' as const,
        supportedModels: Object.freeze(['gpt-5.5']),
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
        cooldownUntil: null,
      }),
    executeStreamingRequest: async function* (request: ExecuteStreamingRequest): AsyncIterable<ConnectorStreamEvent> {
      void request
      for (const event of streamEvents) {
        yield copyStreamEventSnapshot(event)
      }
    },
  })
}
