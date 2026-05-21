import { describe, expect, test } from 'vitest'

import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'

describe('createMockSupplierConnector account-operation parity', () => {
  test('startConnection returns a deterministic non-PII connectorSessionRef', async () => {
    // Arrange
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-1' })
    const request = Object.freeze({ supplierUserId: 'supplier-user-sensitive-1', provider: 'openai' as const })

    // Act
    const firstStarted = await connector.startConnection(request)
    const repeatedStarted = await connector.startConnection(request)

    // Assert
    expect(firstStarted).toEqual({
      status: 'started',
      connectorType: 'mock',
      provider: 'openai',
      authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
      connectorSessionRef: expect.stringMatching(/^mock-session:[a-f0-9]{16}$/),
      expiresAt: '2099-01-01T00:15:00.000Z',
    })
    expect(repeatedStarted).toEqual(firstStarted)
    expect(JSON.stringify(firstStarted)).not.toContain(request.supplierUserId)
    expect(Object.isFrozen(firstStarted)).toBe(true)
  })

  test('startConnection returns distinct connectorSessionRef values when supplier or nonce changes', async () => {
    // Arrange
    const connectorNonceA = createMockSupplierConnector({ connectionNonce: 'nonce-a' })
    const connectorNonceB = createMockSupplierConnector({ connectionNonce: 'nonce-b' })

    // Act
    const baseStarted = await connectorNonceA.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
    const differentSupplierStarted = await connectorNonceA.startConnection({ supplierUserId: 'supplier-user-2', provider: 'openai' })
    const differentNonceStarted = await connectorNonceB.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    // Assert
    if (baseStarted.status !== 'started' || differentSupplierStarted.status !== 'started' || differentNonceStarted.status !== 'started') {
      throw new Error('Expected started connection result')
    }

    expect(differentSupplierStarted.connectorSessionRef).not.toBe(baseStarted.connectorSessionRef)
    expect(differentNonceStarted.connectorSessionRef).not.toBe(baseStarted.connectorSessionRef)
  })

  test('completeConnection returns deterministic request-distinct refs and no extra secret fields', async () => {
    // Arrange
    const connector = createMockSupplierConnector()
    const request = Object.freeze({
      supplierUserId: 'supplier-user-secret-1',
      provider: 'openai' as const,
      connectorSessionRef: 'session-ref-1',
    })

    // Act
    const firstCompleted = await connector.completeConnection(request)
    const repeatedCompleted = await connector.completeConnection(request)

    // Assert
    expect(repeatedCompleted).toEqual(firstCompleted)
    expect(firstCompleted).toMatchObject({
      status: 'connected',
      provider: 'openai',
      connectorType: 'cliproxy_sidecar',
      accountLabel: 'Mock authorized account',
      connectedAt: '2026-04-25T00:00:00.000Z',
    })
    if (firstCompleted.status !== 'connected' || repeatedCompleted.status !== 'connected') {
      throw new Error('Expected connected completion result')
    }

    expect(firstCompleted.connectorAccountRef).toMatch(/^mock-account:[a-f0-9]{16}$/)
    expect(firstCompleted.encryptedCredentialRef).toMatch(/^mock-credential-ref:[a-f0-9]{16}$/)
    expect(Object.keys(firstCompleted).sort()).toEqual([
      'accountLabel',
      'connectedAt',
      'connectorAccountRef',
      'connectorType',
      'encryptedCredentialRef',
      'planTier',
      'provider',
      'status',
    ])
    const serializedCompletion = JSON.stringify(firstCompleted)
    expect(serializedCompletion).not.toContain(request.supplierUserId)
    expect(serializedCompletion).not.toContain(request.connectorSessionRef)
    expect(Object.isFrozen(firstCompleted)).toBe(true)
  })

  test('completeConnection returns distinct refs for different connector sessions', async () => {
    // Arrange
    const connector = createMockSupplierConnector()

    // Act
    const firstCompleted = await connector.completeConnection({
      supplierUserId: 'supplier-user-secret-1',
      provider: 'openai',
      connectorSessionRef: 'session-ref-1',
    })
    const secondCompleted = await connector.completeConnection({
      supplierUserId: 'supplier-user-secret-1',
      provider: 'openai',
      connectorSessionRef: 'session-ref-2',
    })

    // Assert
    if (firstCompleted.status !== 'connected' || secondCompleted.status !== 'connected') {
      throw new Error('Expected connected completion result')
    }

    expect(secondCompleted.connectorAccountRef).not.toBe(firstCompleted.connectorAccountRef)
    expect(secondCompleted.encryptedCredentialRef).not.toBe(firstCompleted.encryptedCredentialRef)
  })

  test('refreshHealth accepts a request and does not leak request internals', async () => {
    // Arrange
    const connector = createMockSupplierConnector()

    // Act
    const checked = await connector.refreshHealth({
      supplierAccountId: 'supplier-account-secret-1',
      connectorAccountRef: 'connector-account-secret-1',
      provider: 'openai',
    })

    // Assert
    expect(checked).toEqual({
      status: 'checked',
      healthState: 'healthy',
      supportedModels: ['gpt-5.5'],
      checkedAt: '2026-04-25T00:01:00.000Z',
      lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
      cooldownUntil: null,
    })
    expect(JSON.stringify(checked)).not.toContain('supplier-account-secret-1')
    expect(JSON.stringify(checked)).not.toContain('connector-account-secret-1')
    expect(Object.isFrozen(checked)).toBe(true)

    if (checked.status !== 'checked') {
      throw new Error('Expected checked refreshHealth result')
    }

    expect(Object.isFrozen(checked.supportedModels)).toBe(true)
  })

  test('executeStreamingRequest defensively copies configured stream events', async () => {
    // Arrange
    const configuredEvents = [
      { type: 'first_token' as const, occurredAt: '2026-04-26T00:00:00.000Z', upstreamRequestId: 'upstream-1' },
      { type: 'completed' as const, occurredAt: '2026-04-26T00:00:00.010Z' },
    ]
    const connector = createMockSupplierConnector({ streamEvents: configuredEvents })

    configuredEvents[0].upstreamRequestId = 'tampered-after-create'
    configuredEvents.push({ type: 'completed' as const, occurredAt: '2026-04-26T00:00:00.020Z' })

    // Act
    const emittedEvents: unknown[] = []
    for await (const event of connector.executeStreamingRequest({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      authId: 'auth-id-1',
      executionSessionId: 'execution-session-1',
      provider: 'openai',
      model: 'gpt-5.5',
      messages: Object.freeze([{ role: 'user' as const, content: 'hi' }]),
      stream: true,
    })) {
      emittedEvents.push(event)
    }

    // Assert
    expect(emittedEvents).toEqual([
      { type: 'first_token', occurredAt: '2026-04-26T00:00:00.000Z', upstreamRequestId: 'upstream-1' },
      { type: 'completed', occurredAt: '2026-04-26T00:00:00.010Z' },
    ])
    expect(emittedEvents).toHaveLength(2)
    expect(emittedEvents[0]).not.toBe(configuredEvents[0])
    expect(Object.isFrozen(emittedEvents[0])).toBe(true)
  })

  test('executeStreamingRequest protects nested configured stream event objects from post-create mutation', async () => {
    // Arrange
    const configuredEvents = [
      {
        type: 'usage_received' as const,
        occurredAt: '2026-04-26T00:00:00.005Z',
        usage: { inputTokens: 1, outputTokens: 2, billableUnits: 3 },
      },
      { type: 'completed' as const, occurredAt: '2026-04-26T00:00:00.010Z' },
    ]
    const connector = createMockSupplierConnector({ streamEvents: configuredEvents })

    const firstConfiguredEvent = configuredEvents[0]
    if (!firstConfiguredEvent || firstConfiguredEvent.type !== 'usage_received') {
      throw new Error('Expected first configured usage event')
    }

    firstConfiguredEvent.usage.inputTokens = 999
    firstConfiguredEvent.usage.outputTokens = 999
    firstConfiguredEvent.usage.billableUnits = 999

    // Act
    const emittedEvents: unknown[] = []
    for await (const event of connector.executeStreamingRequest({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      authId: 'auth-id-1',
      executionSessionId: 'execution-session-1',
      provider: 'openai',
      model: 'gpt-5.5',
      messages: Object.freeze([{ role: 'user' as const, content: 'hi' }]),
      stream: true,
    })) {
      emittedEvents.push(event)
    }

    // Assert
    expect(emittedEvents).toEqual([
      {
        type: 'usage_received',
        occurredAt: '2026-04-26T00:00:00.005Z',
        usage: { inputTokens: 1, outputTokens: 2, billableUnits: 3 },
      },
      { type: 'completed', occurredAt: '2026-04-26T00:00:00.010Z' },
    ])

    const usageEvent = emittedEvents[0]
    if (typeof usageEvent !== 'object' || usageEvent === null || !('usage' in usageEvent)) {
      throw new Error('Expected usage_received event')
    }

    expect(Object.isFrozen(usageEvent)).toBe(true)
    expect(Object.isFrozen(usageEvent.usage)).toBe(true)
    expect(usageEvent.usage).not.toBe(configuredEvents[0].usage)
  })

  test('returns fresh frozen outputs and does not mutate caller-owned account-operation requests', async () => {
    // Arrange
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-repeat' })
    const startRequest = { supplierUserId: 'supplier-user-1', provider: 'openai' as const }
    const completeRequest = {
      supplierUserId: 'supplier-user-1',
      provider: 'openai' as const,
      connectorSessionRef: 'session-repeat',
    }
    const healthRequest = {
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      provider: 'openai' as const,
    }

    const startRequestBefore = { ...startRequest }
    const completeRequestBefore = { ...completeRequest }
    const healthRequestBefore = { ...healthRequest }

    // Act
    const firstStart = await connector.startConnection(startRequest)
    const secondStart = await connector.startConnection(startRequest)
    const firstComplete = await connector.completeConnection(completeRequest)
    const secondComplete = await connector.completeConnection(completeRequest)
    const firstHealth = await connector.refreshHealth(healthRequest)
    const secondHealth = await connector.refreshHealth(healthRequest)

    // Assert
    expect(startRequest).toEqual(startRequestBefore)
    expect(completeRequest).toEqual(completeRequestBefore)
    expect(healthRequest).toEqual(healthRequestBefore)

    expect(firstStart).toEqual(secondStart)
    expect(firstStart).not.toBe(secondStart)
    expect(Object.isFrozen(firstStart)).toBe(true)
    expect(Object.isFrozen(secondStart)).toBe(true)

    expect(firstComplete).toEqual(secondComplete)
    expect(firstComplete).not.toBe(secondComplete)
    expect(Object.isFrozen(firstComplete)).toBe(true)
    expect(Object.isFrozen(secondComplete)).toBe(true)

    expect(firstHealth).toEqual(secondHealth)
    expect(firstHealth).not.toBe(secondHealth)
    expect(Object.isFrozen(firstHealth)).toBe(true)
    expect(Object.isFrozen(secondHealth)).toBe(true)

    if (firstHealth.status !== 'checked' || secondHealth.status !== 'checked') {
      throw new Error('Expected checked refreshHealth result')
    }

    expect(Object.isFrozen(firstHealth.supportedModels)).toBe(true)
    expect(Object.isFrozen(secondHealth.supportedModels)).toBe(true)
    expect(firstHealth.supportedModels).not.toBe(secondHealth.supportedModels)
    expect(firstHealth.supportedModels).toEqual(secondHealth.supportedModels)
  })
})
