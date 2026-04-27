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
      provider: 'openai',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      stream: true,
    })) {
      streamEvents.push(event)
    }

    expect(streamEvents).toEqual([])
  })

  test('returns an immutable unavailable result with stable reference across repeated calls', async () => {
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

    expect(startResult).toBe(secondStartResult)
    expect(startResult).toBe(completeResult)
    expect(startResult).toBe(healthResult)
    expect(startResult).toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })
    expect(Object.isFrozen(startResult)).toBe(true)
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

    expect(resultAfterMutationAttempt).toBe(unavailableResult)
    expect(resultAfterMutationAttempt).toEqual({
      status: 'unavailable',
      reason: 'supplier_connector_not_configured',
    })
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

  test('supports deeply nested allowed connector payloads without recursion overflow', () => {
    let deepPayload: unknown = { status: 'checked' }

    for (let index = 0; index < 12_000; index += 1) {
      deepPayload = { usage: deepPayload }
    }

    expect(() => assertConnectorResultHasNoFinancialTruth(deepPayload)).not.toThrow()
  })

  test('supports cyclic allowed connector payloads without recursion overflow', () => {
    const cyclicPayload: { status: string; usage?: unknown } = { status: 'checked' }
    cyclicPayload.usage = cyclicPayload

    expect(() => assertConnectorResultHasNoFinancialTruth(cyclicPayload)).not.toThrow()
  })
})
