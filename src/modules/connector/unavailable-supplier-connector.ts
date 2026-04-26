import type {
  CompleteConnectionResult,
  ConnectorStreamEvent,
  RefreshHealthResult,
  StartConnectionResult,
  SupplierConnector,
} from './supplier-connector'

const unavailableResult = Object.freeze({
  status: 'unavailable' as const,
  reason: 'supplier_connector_not_configured' as const,
})

async function* emptyStream(): AsyncIterable<ConnectorStreamEvent> {
  yield* []
}

export function createUnavailableSupplierConnector(): SupplierConnector {
  return Object.freeze({
    startConnection: async (): Promise<StartConnectionResult> => unavailableResult,
    completeConnection: async (): Promise<CompleteConnectionResult> => unavailableResult,
    refreshHealth: async (): Promise<RefreshHealthResult> => unavailableResult,
    executeStreamingRequest: () => emptyStream(),
  })
}
