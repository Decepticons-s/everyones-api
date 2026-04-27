import { describe, expect, test } from 'vitest'

import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'

describe('createUnavailableSupplierConnector parity and safety', () => {
  test('returns frozen safe unavailable shapes and does not leak request internals for account operations', async () => {
    // Arrange
    const connector = createUnavailableSupplierConnector()
    const startRequest = { supplierUserId: 'supplier-user-secret-α', provider: 'openai' as const }
    const completeRequest = {
      supplierUserId: 'supplier-user-secret-β',
      provider: 'openai' as const,
      connectorSessionRef: 'session-secret-β',
    }
    const refreshRequest = {
      supplierAccountId: 'supplier-account-secret-γ',
      connectorAccountRef: 'connector-account-secret-γ',
      provider: 'openai' as const,
    }

    const startRequestBefore = { ...startRequest }
    const completeRequestBefore = { ...completeRequest }
    const refreshRequestBefore = { ...refreshRequest }

    // Act
    const started = await connector.startConnection(startRequest)
    const completed = await connector.completeConnection(completeRequest)
    const refreshed = await connector.refreshHealth(refreshRequest)

    // Assert
    expect(startRequest).toEqual(startRequestBefore)
    expect(completeRequest).toEqual(completeRequestBefore)
    expect(refreshRequest).toEqual(refreshRequestBefore)

    const expectedUnavailable = {
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    }

    expect(started).toEqual(expectedUnavailable)
    expect(completed).toEqual(expectedUnavailable)
    expect(refreshed).toEqual(expectedUnavailable)

    expect(Object.isFrozen(started)).toBe(true)
    expect(Object.isFrozen(completed)).toBe(true)
    expect(Object.isFrozen(refreshed)).toBe(true)

    expect(Object.keys(started).sort()).toEqual(['reason', 'status'])
    expect(Object.keys(completed).sort()).toEqual(['reason', 'status'])
    expect(Object.keys(refreshed).sort()).toEqual(['reason', 'status'])

    expect(JSON.stringify(started)).not.toContain('supplier-user-secret-α')
    expect(JSON.stringify(completed)).not.toContain('supplier-user-secret-β')
    expect(JSON.stringify(completed)).not.toContain('session-secret-β')
    expect(JSON.stringify(refreshed)).not.toContain('supplier-account-secret-γ')
    expect(JSON.stringify(refreshed)).not.toContain('connector-account-secret-γ')
  })

  test('executeStreamingRequest keeps caller-owned request immutable and emits no unavailable internals', async () => {
    // Arrange
    const connector = createUnavailableSupplierConnector()
    const request = {
      supplierAccountId: 'supplier-account-secret-δ',
      connectorAccountRef: 'connector-account-secret-δ',
      provider: 'openai' as const,
      model: 'gpt-5.5',
      messages: [{ role: 'user' as const, content: 'token=raw-secret 🚫' }],
      stream: true as const,
    }
    const requestBefore = {
      ...request,
      messages: request.messages.map((message) => ({ ...message })),
    }

    // Act
    const events: unknown[] = []
    for await (const event of connector.executeStreamingRequest(request)) {
      events.push(event)
    }

    // Assert
    expect(events).toEqual([])
    expect(request).toEqual(requestBefore)
    expect(JSON.stringify(events)).not.toContain('supplier-account-secret-δ')
    expect(JSON.stringify(events)).not.toContain('connector-account-secret-δ')
    expect(JSON.stringify(events)).not.toContain('raw-secret')
  })
})
