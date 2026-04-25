import type { SupplierConnector } from './supplier-connector'

export function createUnavailableSupplierConnector(): SupplierConnector {
  return Object.freeze({
    startConnection: async () =>
      Object.freeze({
        status: 'unavailable' as const,
        reason: 'supplier_connector_not_configured' as const,
      }),
  })
}
