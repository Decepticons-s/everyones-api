import { describe, expect, test, vi } from 'vitest'

import type { ConnectorStreamEvent, ExecuteStreamingRequest, SupplierConnector } from '@/modules/connector/supplier-connector'
import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'
import type { SupplierAccountRecord } from '@/modules/suppliers/supplier-service'
import { createSupplierStreamingService } from '@/modules/suppliers/supplier-streaming-service'

const baseSupplierAccount: SupplierAccountRecord = Object.freeze({
  id: 'supplier-account-1',
  connectorSessionId: '40000000-0000-0000-0000-000000000001',
  supplierUserId: 'supplier-user-1',
  provider: 'openai',
  planTier: null,
  accountLabel: 'Primary authorized account',
  connectorType: 'cliproxy_sidecar',
  authId: 'cliproxy-internal-account-1',
  connectorAccountRef: 'cliproxy-internal-account-1',
  encryptedCredentialRef: 'kms://supplier-account-1',
  routeWeight: 100,
  status: 'active',
  healthState: 'healthy',
  lastHealthCheckAt: null,
  lastTokenRefreshAt: null,
  cooldownUntil: null,
  failureCountRecent: 0,
  latencyEwmaMs: null,
  createdAt: '2026-04-25T00:00:00.000Z',
  updatedAt: '2026-04-25T00:00:00.000Z',
  disabledAt: null,
})

function createRepository(
  overrides: Partial<Pick<SupplierRepository, 'findSupplierAccountById'>> = Object.freeze({}),
): Pick<SupplierRepository, 'findSupplierAccountById'> {
  return Object.freeze({
    findSupplierAccountById: async () => baseSupplierAccount,
    ...overrides,
  })
}

function createConnector(
  overrides: Partial<Pick<SupplierConnector, 'executeStreamingRequest'>> = Object.freeze({}),
): Pick<SupplierConnector, 'executeStreamingRequest'> {
  return Object.freeze({
    executeStreamingRequest: async function* () {
      yield* []
    },
    ...overrides,
  })
}

async function collectEvents(stream: AsyncIterable<ConnectorStreamEvent>): Promise<readonly ConnectorStreamEvent[]> {
  const events: ConnectorStreamEvent[] = []

  for await (const event of stream) {
    events.push(event)
  }

  return Object.freeze(events)
}

function createHostileStreamEvent<TEvent extends ConnectorStreamEvent>(
  baseEvent: TEvent,
  hostileFields: Readonly<Record<string, unknown>>,
): TEvent {
  return Object.freeze({
    ...baseEvent,
    ...hostileFields,
  }) as TEvent
}

function ensureCapturedRequest(request: ExecuteStreamingRequest | null): ExecuteStreamingRequest {
  if (!request) {
    throw new Error('Expected connector request to be captured')
  }

  return request
}

describe('supplier streaming service', () => {
  test('executes one streaming request through connector path and emits sanitized immutable lifecycle events', async () => {
    const privateConnectorAccountRef = 'private-connector-account-ref-stream-1'
    const privateEncryptedCredentialRef = "kms://private-credential-ref-stream-1-🔥-';DROP TABLE creds;"
    const privateConnectorSessionRef = 'private-connector-session-ref-stream-1'
    const privateCompletionReservationToken = 'private-completion-reservation-token-stream-1'

    const firstTokenBase = {
      type: 'first_token',
      occurredAt: '2026-04-27T00:00:00.000Z',
      upstreamRequestId: 'upstream-request-1',
    } satisfies Extract<ConnectorStreamEvent, { type: 'first_token' }>

    const chunkBase = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:00.010Z',
      delta: 'hello',
    } satisfies Extract<ConnectorStreamEvent, { type: 'chunk' }>

    const usageBase = {
      type: 'usage_received',
      occurredAt: '2026-04-27T00:00:00.020Z',
      usage: Object.freeze({ inputTokens: 3, outputTokens: 5, billableUnits: 8 }),
    } satisfies Extract<ConnectorStreamEvent, { type: 'usage_received' }>

    const completedBase = {
      type: 'completed',
      occurredAt: '2026-04-27T00:00:00.030Z',
    } satisfies Extract<ConnectorStreamEvent, { type: 'completed' }>

    const executeStreamingRequest = vi.fn(async function* () {
      yield createHostileStreamEvent(firstTokenBase, {
        connectorAccountRef: privateConnectorAccountRef,
      })

      yield createHostileStreamEvent(chunkBase, {
        connectorSessionRef: privateConnectorSessionRef,
      })

      yield createHostileStreamEvent(usageBase, {
        encryptedCredentialRef: privateEncryptedCredentialRef,
      })

      yield createHostileStreamEvent(completedBase, {
        completionReservationToken: privateCompletionReservationToken,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(executeStreamingRequest).toHaveBeenCalledWith({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'cliproxy-internal-account-1',
      authId: 'cliproxy-internal-account-1',
      executionSessionId: 'execution-session-1',
      provider: 'openai',
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      stream: true,
    })

    expect(events).toEqual([
      {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: 'upstream-request-1',
      },
      {
        type: 'chunk',
        occurredAt: '2026-04-27T00:00:00.010Z',
        delta: 'hello',
      },
      {
        type: 'usage_received',
        occurredAt: '2026-04-27T00:00:00.020Z',
        usage: { inputTokens: 3, outputTokens: 5, billableUnits: 8 },
      },
      {
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      },
    ])

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'usage_received', 'completed'])

    const usageEvent = events[2]
    if (!usageEvent || usageEvent.type !== 'usage_received') {
      throw new Error('Expected usage_received event')
    }

    expect(Object.isFrozen(events)).toBe(true)
    expect(events.every((event) => Object.isFrozen(event))).toBe(true)
    expect(Object.isFrozen(usageEvent.usage)).toBe(true)

    const serialized = JSON.stringify(events)
    const forbiddenTokens = [
      'connectorAccountRef',
      'encryptedCredentialRef',
      'connectorSessionRef',
      'completionReservationToken',
      privateConnectorAccountRef,
      privateEncryptedCredentialRef,
      privateConnectorSessionRef,
      privateCompletionReservationToken,
      'kms://',
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(serialized).not.toContain(forbiddenToken)
    }
  })

  test('allows sanitized tool_call_delta events through the connector financial boundary', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const toolCallDeltaBase = {
        type: 'tool_call_delta',
        occurredAt: '2026-04-27T00:00:00.015Z',
        toolCallDelta: Object.freeze({
          index: 0,
          id: 'call_123',
          type: 'function' as const,
          function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"pwd"}' }),
        }),
      } satisfies Extract<ConnectorStreamEvent, { type: 'tool_call_delta' }>

      yield createHostileStreamEvent(toolCallDeltaBase, {
        connectorAccountRef: 'private-connector-account-ref-tool-call',
      })
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      } satisfies Extract<ConnectorStreamEvent, { type: 'completed' }>)
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    )

    expect(events).toEqual([
      {
        type: 'tool_call_delta',
        occurredAt: '2026-04-27T00:00:00.015Z',
        toolCallDelta: {
          index: 0,
          id: 'call_123',
          type: 'function',
          function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' },
        },
      },
      { type: 'completed', occurredAt: '2026-04-27T00:00:00.030Z' },
    ])
    expect(JSON.stringify(events)).not.toContain('private-connector-account-ref-tool-call')
  })

  test('fails closed when account is missing', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository({
        findSupplierAccountById: async () => null,
      }),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_account_not_found')

    expect(executeStreamingRequest).not.toHaveBeenCalled()
  })

  test('fails closed when account is not owned by supplier user', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            supplierUserId: 'other-supplier-user',
          }),
      }),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_account_not_found')

    expect(executeStreamingRequest).not.toHaveBeenCalled()
  })

  test('fails closed when selected auth does not match the supplier account authId', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'other-auth-id',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_account_not_found')

    expect(executeStreamingRequest).not.toHaveBeenCalled()
  })

  test('fails closed for invalid request fields before repository and connector calls', async () => {
    const findSupplierAccountById = vi.fn(async () => baseSupplierAccount)
    const executeStreamingRequest = vi.fn(async function* () {
      yield* []
    })

    const service = createSupplierStreamingService({
      repository: createRepository({ findSupplierAccountById }),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: '   ',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_account_not_found')

    expect(findSupplierAccountById).not.toHaveBeenCalled()
    expect(executeStreamingRequest).not.toHaveBeenCalled()
  })

  test('snapshots messages before async gaps so caller mutations do not alter connector input', async () => {
    let capturedConnectorRequest: ExecuteStreamingRequest | null = null
    const executeStreamingRequest = vi.fn(async function* (request: ExecuteStreamingRequest) {
      capturedConnectorRequest = request
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      } satisfies Extract<ConnectorStreamEvent, { type: 'completed' }>)
    })

    let releaseRepository!: () => void
    const repositoryBarrier = new Promise<void>((resolve) => {
      releaseRepository = () => resolve()
    })

    const service = createSupplierStreamingService({
      repository: createRepository({
        findSupplierAccountById: async () => {
          await repositoryBarrier
          return baseSupplierAccount
        },
      }),
      connector: createConnector({ executeStreamingRequest }),
    })

    const mutableMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [{
      role: 'user',
      content: 'before',
    }]

    const streamPromise = collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: mutableMessages,
      }),
    )

    mutableMessages[0] = { role: 'assistant', content: 'after' }
    releaseRepository()

    await streamPromise

    expect(executeStreamingRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: 'user', content: 'before' }],
      }),
    )

    expect(capturedConnectorRequest).toBeDefined()
    const ensuredConnectorRequest = ensureCapturedRequest(capturedConnectorRequest)

    expect(Object.isFrozen(ensuredConnectorRequest.messages)).toBe(true)
    expect(Object.isFrozen(ensuredConnectorRequest.messages[0])).toBe(true)
  })

  test('snapshots tool config before async gaps so caller mutations do not alter connector input', async () => {
    let capturedConnectorRequest: ExecuteStreamingRequest | null = null
    const executeStreamingRequest = vi.fn(async function* (request: ExecuteStreamingRequest) {
      capturedConnectorRequest = request
      yield Object.freeze({
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      } satisfies Extract<ConnectorStreamEvent, { type: 'completed' }>)
    })

    let releaseRepository!: () => void
    const repositoryBarrier = new Promise<void>((resolve) => {
      releaseRepository = () => resolve()
    })

    const service = createSupplierStreamingService({
      repository: createRepository({
        findSupplierAccountById: async () => {
          await repositoryBarrier
          return baseSupplierAccount
        },
      }),
      connector: createConnector({ executeStreamingRequest }),
    })

    const mutableToolConfig = {
      tools: [{ type: 'function', function: { name: 'exec_command' } }],
      toolChoice: 'auto',
      parallelToolCalls: true,
    }

    const streamPromise = collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        toolConfig: mutableToolConfig,
      }),
    )

    mutableToolConfig.tools[0] = { type: 'function', function: { name: 'mutated_tool' } }
    mutableToolConfig.toolChoice = 'none'
    releaseRepository()

    await streamPromise

    const ensuredConnectorRequest = ensureCapturedRequest(capturedConnectorRequest)
    expect(ensuredConnectorRequest.toolConfig).toEqual({
      tools: [{ type: 'function', function: { name: 'exec_command' } }],
      toolChoice: 'auto',
      parallelToolCalls: true,
    })
    expect(Object.isFrozen(ensuredConnectorRequest.toolConfig)).toBe(true)
    expect(Object.isFrozen(ensuredConnectorRequest.toolConfig?.tools)).toBe(true)
    expect(Object.isFrozen(ensuredConnectorRequest.toolConfig?.tools?.[0])).toBe(true)
  })

  test('sanitizes upstream_failed safeMessage and returns immutable event payload', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const upstreamFailedBase = {
        type: 'upstream_failed',
        occurredAt: '2026-04-27T00:00:00.040Z',
        retryable: true,
        afterFirstToken: true,
        failureCode: 'upstream_timeout',
        safeMessage: 'connectorAccountRef=abc123 and api-key=shhh',
      } satisfies Extract<ConnectorStreamEvent, { type: 'upstream_failed' }>

      yield createHostileStreamEvent(upstreamFailedBase, {
        encryptedCredentialRef: 'kms://private',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    )

    expect(events).toEqual([
      {
        type: 'upstream_failed',
        occurredAt: '2026-04-27T00:00:00.040Z',
        retryable: true,
        afterFirstToken: true,
        failureCode: 'upstream_timeout',
        safeMessage: 'connectorAccountRef=[redacted] and api-key=[redacted]',
      },
    ])

    const event = events[0]
    expect(event).toBeDefined()
    expect(Object.isFrozen(event)).toBe(true)

    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('abc123')
    expect(serialized).not.toContain('shhh')
    expect(serialized).not.toContain('kms://private')
  })

  test('sanitizes invalid upstreamRequestId on first token events', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const firstTokenBase = {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: '!!! invalid request id !!!',
      } satisfies Extract<ConnectorStreamEvent, { type: 'first_token' }>

      yield createHostileStreamEvent(firstTokenBase, {
        connectorAccountRef: 'private-connector-account-ref-stream-1',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    )

    expect(events).toEqual([
      {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: '[redacted]',
      },
    ])
  })

  test('sanitizes non-string upstreamRequestId on first token events without failing stream', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const firstTokenBase = {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: 12345 as unknown as string,
      } satisfies Extract<ConnectorStreamEvent, { type: 'first_token' }>

      yield createHostileStreamEvent(firstTokenBase, {
        connectorAccountRef: 'private-connector-account-ref-stream-2',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    )

    expect(events).toEqual([
      {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: '[redacted]',
      },
    ])
  })

  test('fails closed with generic connector error when usage_received usage is missing', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const usageBase = {
        type: 'usage_received',
        occurredAt: '2026-04-27T00:00:00.020Z',
        usage: Object.freeze({ inputTokens: 3, outputTokens: 5, billableUnits: 8 }),
      } satisfies Extract<ConnectorStreamEvent, { type: 'usage_received' }>

      yield createHostileStreamEvent(usageBase, {
        usage: undefined,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test('fails closed with generic connector error when usage_received usage is non-object', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const usageBase = {
        type: 'usage_received',
        occurredAt: '2026-04-27T00:00:00.020Z',
        usage: Object.freeze({ inputTokens: 3, outputTokens: 5, billableUnits: 8 }),
      } satisfies Extract<ConnectorStreamEvent, { type: 'usage_received' }>

      yield createHostileStreamEvent(usageBase, {
        usage: 'not-an-object',
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test('fails closed with generic connector error when upstream_failed fields are malformed', async () => {
    const executeStreamingRequest = vi.fn(async function* () {
      const upstreamFailedBase = {
        type: 'upstream_failed',
        occurredAt: '2026-04-27T00:00:00.040Z',
        retryable: true,
        afterFirstToken: true,
        failureCode: 'upstream_timeout',
        safeMessage: 'upstream timeout',
      } satisfies Extract<ConnectorStreamEvent, { type: 'upstream_failed' }>

      yield createHostileStreamEvent(upstreamFailedBase, {
        retryable: 'yes',
        afterFirstToken: null,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test.each([
    'not-a-timestamp',
    `2026-04-27T00:00:00.000Z `,
    '2026-04-27T00:00:00.000Z'.repeat(1000),
  ])('fails closed when streamed event occurredAt is hostile or malformed: %s', async (maliciousOccurredAt) => {
    const executeStreamingRequest = vi.fn(async function* () {
      const completedBase = {
        type: 'completed',
        occurredAt: '2026-04-27T00:00:00.030Z',
      } satisfies Extract<ConnectorStreamEvent, { type: 'completed' }>

      yield createHostileStreamEvent(completedBase, {
        occurredAt: maliciousOccurredAt,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test.each([
    'line 1\nline 2',
    'tab\tindented',
    'windows\r\nnewline',
  ])('accepts chunk delta with expected whitespace controls and preserves immutable payload: %s', async (safeDelta) => {
    const executeStreamingRequest = vi.fn(async function* () {
      const chunkBase = {
        type: 'chunk',
        occurredAt: '2026-04-27T00:00:00.010Z',
        delta: 'hello',
      } satisfies Extract<ConnectorStreamEvent, { type: 'chunk' }>

      yield createHostileStreamEvent(chunkBase, {
        delta: safeDelta,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const events = await collectEvents(
      service.executeStreamingRequest({
        supplierUserId: 'supplier-user-1',
        supplierAccountId: 'supplier-account-1',
        authId: 'cliproxy-internal-account-1',
        executionSessionId: 'execution-session-1',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    )

    expect(events).toEqual([
      {
        type: 'chunk',
        occurredAt: '2026-04-27T00:00:00.010Z',
        delta: safeDelta,
      },
    ])

    expect(Object.isFrozen(events)).toBe(true)
    const event = events[0]
    expect(event).toBeDefined()
    expect(Object.isFrozen(event)).toBe(true)
  })

  test.each([
    42,
    'hello world',
    'helloworld',
    'hello‮world',
    'hello world',
    'hello world',
    'x'.repeat(32001),
  ])('fails closed when chunk delta is hostile or malformed: %s', async (maliciousDelta) => {
    const executeStreamingRequest = vi.fn(async function* () {
      const chunkBase = {
        type: 'chunk',
        occurredAt: '2026-04-27T00:00:00.010Z',
        delta: 'hello',
      } satisfies Extract<ConnectorStreamEvent, { type: 'chunk' }>

      yield createHostileStreamEvent(chunkBase, {
        delta: maliciousDelta,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test.each([
    'api-key=sk-private-123',
    'upstream timeout',
    'FAILURE_CODE',
  ])('fails closed when upstream_failed failureCode is hostile or malformed: %s', async (maliciousFailureCode) => {
    const executeStreamingRequest = vi.fn(async function* () {
      const upstreamFailedBase = {
        type: 'upstream_failed',
        occurredAt: '2026-04-27T00:00:00.040Z',
        retryable: true,
        afterFirstToken: true,
        failureCode: 'upstream_timeout',
        safeMessage: 'upstream timeout',
      } satisfies Extract<ConnectorStreamEvent, { type: 'upstream_failed' }>

      yield createHostileStreamEvent(upstreamFailedBase, {
        failureCode: maliciousFailureCode,
      })
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    await expect(
      collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      ),
    ).rejects.toThrow('supplier_connector_operation_failed')
  })

  test('fails closed when connector throws before first streamed event', async () => {
    const rawSecretLikeMessage = 'connector crashed: token=sk-private-123 supplier-id=acct-secret-1'

    const executeStreamingRequest = vi.fn(async function* () {
      throw new Error(rawSecretLikeMessage)
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    let thrownError: unknown = null
    try {
      await collectEvents(
        service.executeStreamingRequest({
          supplierUserId: 'supplier-user-1',
          supplierAccountId: 'supplier-account-1',
          authId: 'cliproxy-internal-account-1',
          executionSessionId: 'execution-session-1',
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'hello' }],
        }),
      )
    } catch (error: unknown) {
      thrownError = error
    }

    if (!(thrownError instanceof Error)) {
      throw new Error('Expected Error instance')
    }

    expect(thrownError.message).toBe('supplier_connector_operation_failed')
    expect(thrownError.message).not.toContain('sk-private-123')
    expect(thrownError.message).not.toContain('acct-secret-1')
  })

  test('preserves already-yielded safe event when connector throws mid-stream and fails closed', async () => {
    const rawSecretLikeMessage = "connector failed mid-stream with credential=kms://private and token='sk-midstream-123'"

    const executeStreamingRequest = vi.fn(async function* () {
      const firstTokenBase = {
        type: 'first_token',
        occurredAt: '2026-04-27T00:00:00.000Z',
        upstreamRequestId: 'upstream-request-1',
      } satisfies Extract<ConnectorStreamEvent, { type: 'first_token' }>

      yield createHostileStreamEvent(firstTokenBase, {
        connectorAccountRef: 'private-connector-account-ref-stream-2',
      })

      throw new Error(rawSecretLikeMessage)
    })

    const service = createSupplierStreamingService({
      repository: createRepository(),
      connector: createConnector({ executeStreamingRequest }),
    })

    const stream = service.executeStreamingRequest({
      supplierUserId: 'supplier-user-1',
      supplierAccountId: 'supplier-account-1',
      authId: 'cliproxy-internal-account-1',
      executionSessionId: 'execution-session-1',
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
    })

    const iterator = stream[Symbol.asyncIterator]()
    const firstResult = await iterator.next()

    expect(firstResult.done).toBe(false)
    expect(firstResult.value).toEqual({
      type: 'first_token',
      occurredAt: '2026-04-27T00:00:00.000Z',
      upstreamRequestId: 'upstream-request-1',
    })
    expect(Object.isFrozen(firstResult.value)).toBe(true)

    let thrownError: unknown = null
    try {
      await iterator.next()
    } catch (error: unknown) {
      thrownError = error
    }

    if (!(thrownError instanceof Error)) {
      throw new Error('Expected Error instance')
    }

    expect(thrownError.message).toBe('supplier_connector_operation_failed')
    expect(thrownError.message).not.toContain('kms://private')
    expect(thrownError.message).not.toContain('sk-midstream-123')
  })
})
