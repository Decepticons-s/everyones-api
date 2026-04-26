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

  test('rejects connector results that try to carry marketplace financial truth', () => {
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', amount: 10 })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', ledgerEntryId: 'ledger-1' })).toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
    expect(() => assertConnectorResultHasNoFinancialTruth({ connectorAccountRef: 'account-1', status: 'checked' })).not.toThrow()
  })
})
