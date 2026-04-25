import { describe, expect, test } from 'vitest'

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
})
