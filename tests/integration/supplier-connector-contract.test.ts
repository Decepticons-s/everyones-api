import { describe, expect, test, vi } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'

const leakedSecretKeyNamePattern = /accessToken|refreshToken|authorizationHeader|cookie|apiKey/i
const leakedSecretValuePattern = /\b(?:token|secret|api(?:_|-)key|authorization)\s*=\s*[^\s",]+/i

async function collectEvents<T>(events: AsyncIterable<T>): Promise<readonly T[]> {
  const collectedEvents: T[] = []

  for await (const event of events) {
    collectedEvents.push(event)
  }

  return collectedEvents
}

function assertNoSerializedSecretLeak(serialized: string): void {
  expect(serialized).not.toMatch(leakedSecretKeyNamePattern)
  expect(serialized).not.toMatch(leakedSecretValuePattern)
}

const sidecarConfig = Object.freeze({
  baseUrl: 'http://127.0.0.1:4010',
  timeoutMs: 50,
  authorizationUrlAllowlist: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
})

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('mock supplier connector contract', () => {
  test('starts a mocked sidecar connection with deterministic non-PII connectorSessionRef', async () => {
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-contract-1' })
    const request = Object.freeze({ supplierUserId: 'supplier-sensitive-1', provider: 'openai' as const })

    const firstStart = await connector.startConnection(request)
    const repeatedStart = await connector.startConnection(request)
    const serialized = JSON.stringify(firstStart)

    expect(firstStart).toMatchObject({
      status: 'started',
      connectorType: 'mock',
      provider: 'openai',
      authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
      connectorSessionRef: expect.stringMatching(/^mock-session:[a-f0-9]{16}$/),
    })
    expect(repeatedStart).toEqual(firstStart)
    expect(serialized).not.toContain(request.supplierUserId)
    assertNoSerializedSecretLeak(serialized)
  })

  test('produces start connectorSessionRef values distinct by supplier or nonce', async () => {
    const connectorNonceA = createMockSupplierConnector({ connectionNonce: 'nonce-contract-a' })
    const connectorNonceB = createMockSupplierConnector({ connectionNonce: 'nonce-contract-b' })

    const baseStart = await connectorNonceA.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })
    const differentSupplierStart = await connectorNonceA.startConnection({ supplierUserId: 'supplier-2', provider: 'openai' })
    const differentNonceStart = await connectorNonceB.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })

    if (baseStart.status !== 'started' || differentSupplierStart.status !== 'started' || differentNonceStart.status !== 'started') {
      throw new Error('expected started connection')
    }

    expect(differentSupplierStart.connectorSessionRef).not.toBe(baseStart.connectorSessionRef)
    expect(differentNonceStart.connectorSessionRef).not.toBe(baseStart.connectorSessionRef)
  })

  test('keeps completion idempotent by connector session reference for safe reconcile', async () => {
    const connector = createMockSupplierConnector()
    const request = Object.freeze({ supplierUserId: 'supplier-1', provider: 'openai' as const, connectorSessionRef: 'mock-session:idempotent-1' })

    const firstCompletion = await connector.completeConnection(request)
    const repeatedCompletion = await connector.completeConnection(request)

    expect(repeatedCompletion).toEqual(firstCompletion)

    if (firstCompletion.status !== 'connected' || repeatedCompletion.status !== 'connected') {
      throw new Error('expected connected completion')
    }

    expect(firstCompletion.connectorAccountRef).toMatch(/^mock-account:[a-f0-9]{16}$/)
    expect(firstCompletion.encryptedCredentialRef).toMatch(/^mock-credential-ref:[a-f0-9]{16}$/)
  })

  test('produces request-distinct completion refs across connector sessions without leaking raw identifiers', async () => {
    const connector = createMockSupplierConnector()
    const supplierUserId = 'supplier-sensitive-1'

    const firstCompletion = await connector.completeConnection({
      supplierUserId,
      provider: 'openai',
      connectorSessionRef: 'mock-session:distinct-1',
    })
    const secondCompletion = await connector.completeConnection({
      supplierUserId,
      provider: 'openai',
      connectorSessionRef: 'mock-session:distinct-2',
    })

    if (firstCompletion.status !== 'connected' || secondCompletion.status !== 'connected') {
      throw new Error('expected connected completion')
    }

    expect(secondCompletion.connectorAccountRef).not.toBe(firstCompletion.connectorAccountRef)
    expect(secondCompletion.encryptedCredentialRef).not.toBe(firstCompletion.encryptedCredentialRef)

    const serialized = JSON.stringify({ firstCompletion, secondCompletion })
    expect(serialized).not.toContain(supplierUserId)
    expect(serialized).not.toContain('mock-session:distinct-1')
    expect(serialized).not.toContain('mock-session:distinct-2')
  })

  test('enforces completeConnection parity fields and omits request identifiers from serialized payload', async () => {
    const connector = createMockSupplierConnector()
    const request = Object.freeze({
      supplierUserId: 'supplier-user-sensitive-1',
      provider: 'openai' as const,
      connectorSessionRef: 'connector-session-sensitive-1',
    })

    const completion = await connector.completeConnection(request)
    const serialized = JSON.stringify(completion)

    expect(completion.status).toBe('connected')
    if (completion.status !== 'connected') {
      throw new Error('expected connected completion')
    }

    expect(completion.provider).toBe(request.provider)
    expect(completion.connectorType).toBe('cliproxy_sidecar')
    expect(serialized).not.toContain(request.supplierUserId)
    expect(serialized).not.toContain(request.connectorSessionRef)
  })

  test('returns the same logical completion for repeated calls with the same supplier scope and serializes safely', async () => {
    const connector = createMockSupplierConnector()
    const connectorSessionRef = 'mock-session:idempotent-serialized-1'

    const firstCompletion = await connector.completeConnection({
      supplierUserId: 'supplier-1',
      provider: 'openai',
      connectorSessionRef,
    })
    const repeatedCompletion = await connector.completeConnection({
      supplierUserId: 'supplier-1',
      provider: 'openai',
      connectorSessionRef,
    })

    expect(repeatedCompletion).toEqual(firstCompletion)

    const serialized = JSON.stringify({ firstCompletion, repeatedCompletion })
    assertNoSerializedSecretLeak(serialized)
  })

  test('normalizes mocked streaming lifecycle events for request-attempt finalization', async () => {
    const connector = createMockSupplierConnector({
      streamEvents: [
        { type: 'first_token', occurredAt: '2026-04-25T00:00:00.000Z', upstreamRequestId: 'upstream-1' },
        { type: 'chunk', occurredAt: '2026-04-25T00:00:00.010Z', delta: 'hello' },
        {
          type: 'usage_received',
          occurredAt: '2026-04-25T00:00:00.020Z',
          usage: { inputTokens: 3, outputTokens: 5, billableUnits: 8 },
        },
        { type: 'completed', occurredAt: '2026-04-25T00:00:00.030Z' },
      ],
    })

    const events = await collectEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'mock-account-1',
        authId: 'auth-id-1',
        executionSessionId: 'execution-session-1',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: true,
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'usage_received', 'completed'])
  })

  test('assembles an internal OpenAI-like mocked streaming sequence without leaking sensitive request or financial fields', async () => {
    const configuredEvents = Object.freeze([
      Object.freeze({
        type: 'first_token' as const,
        occurredAt: '2026-04-26T00:00:00.000Z',
        upstreamRequestId: 'upstream-openai-like-1',
      }),
      Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-26T00:00:00.010Z', delta: 'Hello' }),
      Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-26T00:00:00.020Z', delta: ' world' }),
      Object.freeze({
        type: 'usage_received' as const,
        occurredAt: '2026-04-26T00:00:00.030Z',
        usage: Object.freeze({ inputTokens: 4, outputTokens: 6, billableUnits: 10 }),
      }),
      Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-26T00:00:00.040Z' }),
    ])
    const connector = createMockSupplierConnector({ streamEvents: configuredEvents })
    const request = Object.freeze({
      supplierAccountId: 'supplier-account-sensitive-1',
      connectorAccountRef: 'connector-account-sensitive-1',
      authId: 'auth-id-sensitive-1',
      executionSessionId: 'execution-session-sensitive-1',
      provider: 'openai' as const,
      model: 'gpt-5.5',
      messages: Object.freeze([{ role: 'user' as const, content: 'Top secret prompt payload' }]),
      stream: true as const,
    })

    const firstAttemptEvents = await collectEvents(connector.executeStreamingRequest(request))
    const secondAttemptEvents = await collectEvents(connector.executeStreamingRequest(request))

    expect(firstAttemptEvents.map((event) => event.type)).toEqual(['first_token', 'chunk', 'chunk', 'usage_received', 'completed'])

    const assembledText = firstAttemptEvents
      .filter((event): event is Extract<(typeof firstAttemptEvents)[number], { type: 'chunk' }> => event.type === 'chunk')
      .map((event) => event.delta)
      .join('')
    expect(assembledText).toBe('Hello world')

    const serialized = JSON.stringify(firstAttemptEvents)
    expect(serialized).not.toContain(request.supplierAccountId)
    expect(serialized).not.toContain(request.connectorAccountRef)
    expect(serialized).not.toContain('Top secret prompt payload')
    expect(serialized).not.toMatch(/buyerDebit|supplierCredit|platformFee|wallet|ledger/i)
    assertNoSerializedSecretLeak(serialized)

    expect(secondAttemptEvents).toEqual(firstAttemptEvents)
    expect(secondAttemptEvents).not.toBe(firstAttemptEvents)

    for (const [index, secondEvent] of secondAttemptEvents.entries()) {
      const firstEvent = firstAttemptEvents[index]
      expect(secondEvent).not.toBe(firstEvent)
      expect(Object.isFrozen(secondEvent)).toBe(true)

      if (secondEvent.type === 'first_token') {
        expect(Object.keys(secondEvent).sort()).toEqual(['occurredAt', 'type', 'upstreamRequestId'])
      }

      if (secondEvent.type === 'chunk') {
        expect(Object.keys(secondEvent).sort()).toEqual(['delta', 'occurredAt', 'type'])
      }

      if (secondEvent.type === 'usage_received') {
        expect(Object.keys(secondEvent).sort()).toEqual(['occurredAt', 'type', 'usage'])
        expect(firstEvent.type).toBe('usage_received')

        if (firstEvent.type !== 'usage_received') {
          throw new Error('expected matching usage_received event across attempts')
        }

        expect(secondEvent.usage).not.toBe(firstEvent.usage)
        expect(Object.isFrozen(secondEvent.usage)).toBe(true)
        expect(Object.keys(secondEvent.usage).sort()).toEqual(['billableUnits', 'inputTokens', 'outputTokens'])
      }

      if (secondEvent.type === 'completed') {
        expect(Object.keys(secondEvent).sort()).toEqual(['occurredAt', 'type'])
      }
    }
  })

  test('flags secret-looking serialized streaming payloads under benign keys', async () => {
    const events = [
      {
        type: 'upstream_failed',
        occurredAt: '2026-04-25T00:00:00.000Z',
        retryable: true,
        afterFirstToken: false,
        failureCode: 'upstream_bootstrap_failed',
        safeMessage: 'diagnostic: token=raw-stream-secret',
      },
    ]
    const serialized = JSON.stringify(events)

    expect(() => assertNoSerializedSecretLeak(serialized)).toThrow()
  })

  test('returns deterministic lifecycle events across repeated streaming attempts', async () => {
    const connector = createMockSupplierConnector()

    const request = {
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'mock-account-1',
      authId: 'auth-id-1',
      executionSessionId: 'execution-session-1',
      provider: 'openai' as const,
      model: 'gpt-5.5',
      messages: [{ role: 'user' as const, content: 'Hello' }],
      stream: true as const,
    }

    const firstAttemptEvents = await collectEvents(connector.executeStreamingRequest(request))
    const secondAttemptEvents = await collectEvents(connector.executeStreamingRequest(request))

    expect(firstAttemptEvents).toEqual(secondAttemptEvents)
    expect(firstAttemptEvents.map((event) => event.type)).toEqual(['first_token', 'chunk', 'usage_received', 'completed'])

    const chunkEvent = firstAttemptEvents.find((event) => event.type === 'chunk')
    expect(chunkEvent).toMatchObject({
      type: 'chunk',
      delta: 'mock response',
    })
  })

  test('serializes sidecar refresh health safeMessage without leaking secret-looking value pairs', async () => {
    const connector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'degraded',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: 'trace token=abc123 secret=top api_key=my-key authorization=Bearer-raw',
        }),
      ),
    })

    const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })
    const serialized = JSON.stringify(result)

    expect(result).toMatchObject({
      safeMessage: 'trace token=[redacted] secret=[redacted] api_key=[redacted] authorization=[redacted]',
    })
    expect(serialized).not.toMatch(/token=abc123|secret=top|api_key=my-key|authorization=Bearer-raw/)
  })

  test('marks pre-first-token failures as retryable without billing fields', async () => {
    const connector = createMockSupplierConnector({
      streamEvents: [
        {
          type: 'upstream_failed',
          occurredAt: '2026-04-25T00:00:00.000Z',
          retryable: true,
          afterFirstToken: false,
          failureCode: 'upstream_bootstrap_failed',
          safeMessage: 'Upstream failed before streaming started.',
        },
      ],
    })

    const events = await collectEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'mock-account-1',
        authId: 'auth-id-1',
        executionSessionId: 'execution-session-1',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: true,
      }),
    )
    const serialized = JSON.stringify(events)

    expect(events).toEqual([
      {
        type: 'upstream_failed',
        occurredAt: '2026-04-25T00:00:00.000Z',
        retryable: true,
        afterFirstToken: false,
        failureCode: 'upstream_bootstrap_failed',
        safeMessage: 'Upstream failed before streaming started.',
      },
    ])
    expect(serialized).not.toMatch(/buyerDebit|supplierCredit|platformFee|wallet|ledger/i)
    assertNoSerializedSecretLeak(serialized)
  })

  test('enforces start/complete/refresh keyset parity and secret-safe payloads across mock and sidecar adapters', async () => {
    const sharedSupplierUserId = 'supplier-user-1'
    const sharedSessionRef = 'connector-session-1'
    const sharedSupplierAccountId = 'supplier-account-1'
    const sharedConnectorAccountRef = 'connector-account-1'

    const mockConnector = createMockSupplierConnector()
    const sidecarConnector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async (input) => {
        const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

        if (requestUrl.endsWith('/supplier-connections/start')) {
          return createJsonResponse({
            authorizationUrl: 'https://connect.example.com/oauth/openai/start',
            connectorSessionRef: 'sidecar-session-1',
            expiresAt: '2026-04-25T01:00:00.000Z',
          })
        }

        if (requestUrl.endsWith('/supplier-connections/complete')) {
          return createJsonResponse({
            connectorAccountRef: 'sidecar-account-1',
            encryptedCredentialRef: 'enc-ref-1',
            accountLabel: 'Sidecar authorized account',
            connectedAt: '2026-04-25T01:01:00.000Z',
          })
        }

        if (requestUrl.endsWith('/supplier-accounts/refresh-health')) {
          return createJsonResponse({
            status: 'checked',
            healthState: 'healthy',
            supportedModels: ['gpt-5.5'],
            checkedAt: '2026-04-25T01:02:00.000Z',
            lastTokenRefreshAt: '2026-04-25T01:02:00.000Z',
            cooldownUntil: null,
          })
        }

        return createJsonResponse({ error: 'unexpected_route' }, 404)
      }),
    })

    const adapterResults = [
      {
        adapterName: 'mock',
        startResult: await mockConnector.startConnection({ supplierUserId: sharedSupplierUserId, provider: 'openai' }),
        completeResult: await mockConnector.completeConnection({
          supplierUserId: sharedSupplierUserId,
          provider: 'openai',
          connectorSessionRef: sharedSessionRef,
        }),
        refreshResult: await mockConnector.refreshHealth({
          supplierAccountId: sharedSupplierAccountId,
          connectorAccountRef: sharedConnectorAccountRef,
          provider: 'openai',
        }),
      },
      {
        adapterName: 'sidecar',
        startResult: await sidecarConnector.startConnection({ supplierUserId: sharedSupplierUserId, provider: 'openai' }),
        completeResult: await sidecarConnector.completeConnection({
          supplierUserId: sharedSupplierUserId,
          provider: 'openai',
          connectorSessionRef: sharedSessionRef,
        }),
        refreshResult: await sidecarConnector.refreshHealth({
          supplierAccountId: sharedSupplierAccountId,
          connectorAccountRef: sharedConnectorAccountRef,
          provider: 'openai',
        }),
      },
    ] as const

    const expectedOperationKeys = Object.freeze({
      startResult: ['authorizationUrl', 'connectorSessionRef', 'connectorType', 'expiresAt', 'provider', 'status'],
      completeResult: ['accountLabel', 'connectedAt', 'connectorAccountRef', 'connectorType', 'encryptedCredentialRef', 'planTier', 'provider', 'status'],
      refreshResult: ['checkedAt', 'cooldownUntil', 'healthState', 'lastTokenRefreshAt', 'status', 'supportedModels'],
    } as const)
    const operationChecks = Object.freeze([
      ['startResult', expectedOperationKeys.startResult],
      ['completeResult', expectedOperationKeys.completeResult],
      ['refreshResult', expectedOperationKeys.refreshResult],
    ] as const)

    for (const adapterResult of adapterResults) {
      for (const [operationName, expectedKeys] of operationChecks) {
        const result = adapterResult[operationName]
        const serialized = JSON.stringify(result)

        expect(Object.keys(result).sort(), `${adapterResult.adapterName} ${operationName} keyset`).toEqual(expectedKeys)
        assertNoSerializedSecretLeak(serialized)
      }

      expect(JSON.stringify(adapterResult.refreshResult), `${adapterResult.adapterName} refresh omits request account ids`).not.toContain(sharedSupplierAccountId)
      expect(JSON.stringify(adapterResult.refreshResult), `${adapterResult.adapterName} refresh omits request connector refs`).not.toContain(sharedConnectorAccountRef)
    }
  })

  test('returns fresh frozen start snapshots with deterministic keysets and no raw internals', async () => {
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-contract-start-freeze' })
    const request = Object.freeze({ supplierUserId: 'supplier-user-immutability', provider: 'openai' as const })

    const firstStart = await connector.startConnection(request)
    const repeatedStart = await connector.startConnection(request)

    expect(firstStart).toEqual(repeatedStart)
    expect(firstStart).not.toBe(repeatedStart)
    expect(Object.isFrozen(firstStart)).toBe(true)
    expect(Object.isFrozen(repeatedStart)).toBe(true)
    expect(Object.keys(firstStart).sort()).toEqual([
      'authorizationUrl',
      'connectorSessionRef',
      'connectorType',
      'expiresAt',
      'provider',
      'status',
    ])
    expect(firstStart).not.toHaveProperty('supplierUserId')
    expect(firstStart).not.toHaveProperty('connectionNonce')

    expect(() => {
      ;(firstStart as unknown as { connectorSessionRef: string }).connectorSessionRef = 'mutated'
    }).toThrow()
  })

  test('returns fresh frozen complete snapshots with deterministic keysets and no raw internals', async () => {
    const connector = createMockSupplierConnector()
    const request = Object.freeze({
      supplierUserId: 'supplier-user-immutability',
      provider: 'openai' as const,
      connectorSessionRef: 'mock-session:immutable-complete-1',
    })

    const firstComplete = await connector.completeConnection(request)
    const repeatedComplete = await connector.completeConnection(request)

    expect(firstComplete).toEqual(repeatedComplete)
    expect(firstComplete).not.toBe(repeatedComplete)
    expect(Object.isFrozen(firstComplete)).toBe(true)
    expect(Object.isFrozen(repeatedComplete)).toBe(true)
    expect(Object.keys(firstComplete).sort()).toEqual([
      'accountLabel',
      'connectedAt',
      'connectorAccountRef',
      'connectorType',
      'encryptedCredentialRef',
      'planTier',
      'provider',
      'status',
    ])
    expect(firstComplete).not.toHaveProperty('supplierUserId')
    expect(firstComplete).not.toHaveProperty('connectorSessionRef')

    expect(() => {
      ;(firstComplete as unknown as { connectorAccountRef: string }).connectorAccountRef = 'mutated'
    }).toThrow()
  })

  test('returns fresh frozen refresh snapshots with deterministic keysets and immutable model arrays across adapters', async () => {
    const sharedRequest = Object.freeze({
      supplierAccountId: 'supplier-account-immutability',
      connectorAccountRef: 'connector-account-immutability',
      provider: 'openai' as const,
    })

    const sidecarConnector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T01:02:00.000Z',
          lastTokenRefreshAt: '2026-04-25T01:02:00.000Z',
          cooldownUntil: null,
        }),
      ),
    })

    const connectors = [
      { adapterName: 'mock', connector: createMockSupplierConnector() },
      { adapterName: 'sidecar', connector: sidecarConnector },
    ] as const

    for (const { adapterName, connector } of connectors) {
      const firstRefresh = await connector.refreshHealth(sharedRequest)
      const repeatedRefresh = await connector.refreshHealth(sharedRequest)

      expect(firstRefresh).toEqual(repeatedRefresh)
      expect(firstRefresh).not.toBe(repeatedRefresh)
      expect(Object.isFrozen(firstRefresh)).toBe(true)
      expect(Object.isFrozen(repeatedRefresh)).toBe(true)
      expect(Object.keys(firstRefresh).sort(), `${adapterName} refresh keyset`).toEqual([
        'checkedAt',
        'cooldownUntil',
        'healthState',
        'lastTokenRefreshAt',
        'status',
        'supportedModels',
      ])

      if (firstRefresh.status !== 'checked') {
        throw new Error('expected checked refresh result')
      }

      expect(Object.isFrozen(firstRefresh.supportedModels), `${adapterName} supportedModels frozen`).toBe(true)
      expect(() => {
        ;(firstRefresh.supportedModels as string[]).push('gpt-6')
      }).toThrow()
      expect(firstRefresh).not.toHaveProperty('supplierAccountId')
      expect(firstRefresh).not.toHaveProperty('connectorAccountRef')
    }
  })

  test('keeps unavailable connector keyset deterministic and frozen across start/complete/refresh', async () => {
    const unavailableConnector = createUnavailableSupplierConnector()

    const startResult = await unavailableConnector.startConnection({ supplierUserId: 'supplier-user-unavailable', provider: 'openai' })
    const completeResult = await unavailableConnector.completeConnection({
      supplierUserId: 'supplier-user-unavailable',
      provider: 'openai',
      connectorSessionRef: 'unavailable-session-ref',
    })
    const refreshResult = await unavailableConnector.refreshHealth({
      supplierAccountId: 'supplier-account-unavailable',
      connectorAccountRef: 'connector-account-unavailable',
      provider: 'openai',
    })

    for (const result of [startResult, completeResult, refreshResult]) {
      expect(result).toEqual({ status: 'unavailable', reason: 'supplier_connector_not_configured' })
      expect(Object.keys(result).sort()).toEqual(['reason', 'status'])
      expect(Object.isFrozen(result)).toBe(true)
      expect(() => {
        ;(result as unknown as { status: string }).status = 'mutated'
      }).toThrow()
    }
  })
})
