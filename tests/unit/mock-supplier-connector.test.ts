import { describe, expect, test } from 'vitest'

import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'

describe('createMockSupplierConnector account-operation parity', () => {
  test('startConnection returns deterministic mock session refs from input', async () => {
    // Arrange
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-1' })

    // Act
    const started = await connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    // Assert
    expect(started).toEqual({
      status: 'started',
      connectorType: 'mock',
      provider: 'openai',
      authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
      connectorSessionRef: 'mock-session:supplier-user-1:openai:nonce-1',
      expiresAt: '2099-01-01T00:15:00.000Z',
    })
    expect(Object.isFrozen(started)).toBe(true)
  })

  test('completeConnection returns deterministic account refs and no extra secret fields', async () => {
    // Arrange
    const connector = createMockSupplierConnector()

    // Act
    const completed = await connector.completeConnection({
      supplierUserId: 'supplier-user-secret-1',
      provider: 'openai',
      connectorSessionRef: 'session-ref-1',
    })

    // Assert
    expect(completed).toEqual({
      status: 'connected',
      provider: 'openai',
      connectorType: 'cliproxy_sidecar',
      connectorAccountRef: 'mock-account:session-ref-1',
      encryptedCredentialRef: 'mock-credential-ref:session-ref-1',
      accountLabel: 'Mock authorized account',
      connectedAt: '2026-04-25T00:00:00.000Z',
    })
    expect(Object.keys(completed).sort()).toEqual([
      'accountLabel',
      'connectedAt',
      'connectorAccountRef',
      'connectorType',
      'encryptedCredentialRef',
      'provider',
      'status',
    ])
    expect(JSON.stringify(completed)).not.toContain('supplier-user-secret-1')
    expect(Object.isFrozen(completed)).toBe(true)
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

  test('returns new immutable objects for repeated account operations', async () => {
    // Arrange
    const connector = createMockSupplierConnector({ connectionNonce: 'nonce-repeat' })
    const startRequest = Object.freeze({ supplierUserId: 'supplier-user-1', provider: 'openai' as const })
    const completeRequest = Object.freeze({
      supplierUserId: 'supplier-user-1',
      provider: 'openai' as const,
      connectorSessionRef: 'session-repeat',
    })
    const healthRequest = Object.freeze({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      provider: 'openai' as const,
    })

    // Act
    const firstStart = await connector.startConnection(startRequest)
    const secondStart = await connector.startConnection(startRequest)
    const firstComplete = await connector.completeConnection(completeRequest)
    const secondComplete = await connector.completeConnection(completeRequest)
    const firstHealth = await connector.refreshHealth(healthRequest)
    const secondHealth = await connector.refreshHealth(healthRequest)

    // Assert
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
