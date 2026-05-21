import { describe, expect, test } from 'vitest'

import { assertConnectorResultHasNoFinancialTruth } from '@/modules/connector/connector-boundary'
import type { SupplierConnector } from '@/modules/connector/supplier-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'

describe('supplier connector boundary', () => {
  test('defines a future sidecar adapter seam without real connector integration', async () => {
    const connector: SupplierConnector = createUnavailableSupplierConnector()

    await expect(connector.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })).resolves.toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })
  })

  test('keeps unavailable connector contract parity across unsupported operations', async () => {
    const connector: SupplierConnector = createUnavailableSupplierConnector()

    await expect(
      connector.completeConnection({ supplierUserId: 'supplier-1', provider: 'openai', connectorSessionRef: 'session-1' }),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'account-1', provider: 'openai' }),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })

    const streamEvents: unknown[] = []
    for await (const event of connector.executeStreamingRequest({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'account-1',
      authId: 'auth-id-1',
      executionSessionId: 'execution-session-1',
      provider: 'openai',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      stream: true,
    })) {
      streamEvents.push(event)
    }

    expect(streamEvents).toEqual([])
  })

  test('returns immutable unavailable results with equal shape and fresh references across repeated calls', async () => {
    const connector: SupplierConnector = createUnavailableSupplierConnector()

    const startResult = await connector.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })
    const secondStartResult = await connector.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })
    const completeResult = await connector.completeConnection({
      supplierUserId: 'supplier-1',
      provider: 'openai',
      connectorSessionRef: 'session-1',
    })
    const healthResult = await connector.refreshHealth({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'account-1',
      provider: 'openai',
    })

    expect(startResult).not.toBe(secondStartResult)
    expect(startResult).not.toBe(completeResult)
    expect(startResult).not.toBe(healthResult)
    expect(startResult).toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })
    expect(secondStartResult).toEqual(startResult)
    expect(completeResult).toEqual(startResult)
    expect(healthResult).toEqual(startResult)
    expect(Object.isFrozen(startResult)).toBe(true)
    expect(Object.isFrozen(secondStartResult)).toBe(true)
    expect(Object.isFrozen(completeResult)).toBe(true)
    expect(Object.isFrozen(healthResult)).toBe(true)
    expect(Object.keys(startResult).sort()).toEqual(['reason', 'status'])
    expect(Object.keys(completeResult).sort()).toEqual(['reason', 'status'])
    expect(Object.keys(healthResult).sort()).toEqual(['reason', 'status'])
  })

  test('prevents mutation side effects on unavailable result shape', async () => {
    const connector: SupplierConnector = createUnavailableSupplierConnector()

    const unavailableResult = await connector.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })

    expect(() => {
      ;(unavailableResult as { status: string }).status = 'started'
    }).toThrow(TypeError)

    const resultAfterMutationAttempt = await connector.completeConnection({
      supplierUserId: 'supplier-1',
      provider: 'openai',
      connectorSessionRef: 'session-1',
    })

    expect(resultAfterMutationAttempt).not.toBe(unavailableResult)
    expect(resultAfterMutationAttempt).toEqual(unavailableResult)
    expect(resultAfterMutationAttempt).toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })
    expect(Object.isFrozen(unavailableResult)).toBe(true)
    expect(Object.isFrozen(resultAfterMutationAttempt)).toBe(true)
    expect(Object.keys(unavailableResult).sort()).toEqual(['reason', 'status'])
    expect(Object.keys(resultAfterMutationAttempt).sort()).toEqual(['reason', 'status'])
  })

  test('rejects connector results that try to carry marketplace financial truth', () => {
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', amount: 10 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', ledgerEntryId: 'ledger-1' })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', buyerDebit: 10 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', supplierCredit: 8 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', platformFee: 2 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', walletBalance: 20 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', status: 'checked' })).not.toThrow()
  })

  test('rejects financial truth keys nested inside allowed usage object', () => {
    const forbiddenEntries = [
      ['ledgerEntryId', 'ledger-1'],
      ['amount', 10],
      ['buyerDebit', 10],
      ['supplierCredit', 8],
      ['platformFee', 2],
      ['walletBalance', 20],
    ] as const

    for (const [forbiddenKey, forbiddenValue] of forbiddenEntries) {
      const payload = {
        connectorAccountRef: 'account-1',
        usage: {
          messages: [
            {
              role: 'assistant',
              content: 'ok',
              usage: {
                [forbiddenKey]: forbiddenValue,
              },
            },
          ],
        },
      }

      expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
        'connector_result_contains_marketplace_financial_truth',
      )
    }
  })

  test('rejects financial truth keys nested inside messages and supportedModels arrays', () => {
    const forbiddenEntries = [
      ['ledgerEntryId', 'ledger-1'],
      ['amount', 10],
      ['buyerDebit', 10],
      ['supplierCredit', 8],
      ['platformFee', 2],
      ['walletBalance', 20],
    ] as const

    for (const [forbiddenKey, forbiddenValue] of forbiddenEntries) {
      const messagesPayload = {
        connectorAccountRef: 'account-1',
        messages: [
          {
            role: 'assistant',
            content: 'ok',
            messages: [
              {
                role: 'assistant',
                content: 'nested',
                usage: [
                  {
                    [forbiddenKey]: forbiddenValue,
                  },
                ],
              },
            ],
          },
        ],
      }

      const supportedModelsPayload = {
        connectorAccountRef: 'account-1',
        supportedModels: [
          {
            model: 'gpt-4o-mini',
            provider: 'openai',
            usage: {
              messages: [
                {
                  role: 'assistant',
                  content: 'ok',
                  [forbiddenKey]: forbiddenValue,
                },
              ],
            },
          },
        ],
      }

      expect(() => assertConnectorResultHasNoFinancialTruth(messagesPayload)).toThrow(
        'connector_result_contains_marketplace_financial_truth',
      )
      expect(() => assertConnectorResultHasNoFinancialTruth(supportedModelsPayload)).toThrow(
        'connector_result_contains_marketplace_financial_truth',
      )
    }
  })

  test('fails closed when allowed-looking properties are throwing getters', () => {
    const payload = {
      connectorAccountRef: 'account-1',
      get status() {
        throw new Error('upstream_getter_failed')
      },
    }

    expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
  })

  test('fails closed when allowed-looking getters return nested marketplace-like financial truth', () => {
    const payload = {
      connectorAccountRef: 'account-1',
      get usage() {
        return {
          messages: [
            {
              role: 'assistant',
              content: 'ok',
              amount: 10,
            },
          ],
        }
      },
    }

    expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
  })

  test('fails closed without invoking getter side effects on connector payload', () => {
    let getterInvocationCount = 0
    const payload: { connectorAccountRef: string; status?: string } = {
      connectorAccountRef: 'account-1',
    }

    Object.defineProperty(payload, 'status', {
      enumerable: true,
      configurable: true,
      get() {
        getterInvocationCount += 1
        return 'checked'
      },
    })

    expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(getterInvocationCount).toBe(0)
  })

  test('allows nested arrays in connector payload when no forbidden financial keys are present', () => {
    const payload = {
      connectorAccountRef: 'account-1',
      usage: [
        { inputTokens: 12, outputTokens: 6, status: 'checked' },
        { inputTokens: 1, outputTokens: 1, status: 'checked' },
      ],
      messages: [
        {
          role: 'user',
          content: 'hello',
          messages: [
            { role: 'assistant', content: 'ok', status: 'checked' },
            { role: 'assistant', content: '測試', status: 'checked' },
          ],
        },
      ],
      supportedModels: [
        { model: 'gpt-4o-mini', provider: 'openai', status: 'checked' },
        { model: 'gpt-4.1-mini', provider: 'openai', status: 'checked' },
      ],
    }

    expect(() => assertConnectorResultHasNoFinancialTruth(payload)).not.toThrow()
  })

  test('supports deeply nested allowed connector payloads without recursion overflow', () => {
    let deepPayload: unknown = { status: 'checked' }

    for (let index = 0; index < 12_000; index += 1) {
      deepPayload = { usage: deepPayload }
    }

    expect(() => assertConnectorResultHasNoFinancialTruth(deepPayload)).not.toThrow()
  })

  test('fails closed when allowed-looking keys contain non-plain object instances', () => {
    const nonPlainPayloads = [
      { connectorAccountRef: 'account-1', occurredAt: new Date('2026-01-01T00:00:00.000Z') },
      { connectorAccountRef: 'account-1', authorizationUrl: new URL('https://example.com/connect') },
      { connectorAccountRef: 'account-1', usage: new Map([['status', 'checked']]) },
      { connectorAccountRef: 'account-1', safeMessage: new Error('upstream failed') },
    ] as const

    for (const payload of nonPlainPayloads) {
      expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
        'connector_result_contains_marketplace_financial_truth',
      )
    }
  })

  test('supports cyclic allowed connector payloads without recursion overflow', () => {
    const cyclicPayload: { status: string; usage?: unknown } = { status: 'checked' }
    cyclicPayload.usage = cyclicPayload

    expect(() => assertConnectorResultHasNoFinancialTruth(cyclicPayload)).not.toThrow()
  })

  test('fails closed when connector payload contains symbol-keyed own properties', () => {
    const symbolKey = Symbol('non-string-key')
    const payload = {
      connectorAccountRef: 'account-1',
    }

    Object.defineProperty(payload, symbolKey, {
      value: 'hidden-financial-truth-like-surface',
      enumerable: true,
      configurable: true,
      writable: true,
    })

    expect(() => assertConnectorResultHasNoFinancialTruth(payload)).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
  })
})
