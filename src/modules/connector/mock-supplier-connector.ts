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
  Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-25T00:00:00.010Z' }),
])

function deepFreezeCopy<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }

  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => deepFreezeCopy(item))) as T
  }

  const copiedObject = Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [key, deepFreezeCopy(nestedValue)]),
  )

  return Object.freeze(copiedObject) as T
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
  const streamEvents = Object.freeze((options.streamEvents ?? defaultStreamEvents).map((event) => deepFreezeCopy(event)))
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
        yield event
      }
    },
  })
}
