import type {
  CompleteConnectionResult,
  ConnectorStreamEvent,
  RefreshHealthResult,
  StartConnectionResult,
  SupplierConnector,
} from './supplier-connector'

function createUnavailableResult() {
  return Object.freeze({
    status: 'unavailable' as const,
    reason: 'supplier_connector_not_configured' as const,
  })
}

async function* emptyStream(): AsyncIterable<ConnectorStreamEvent> {
  yield* []
}

export function createUnavailableSupplierConnector(): SupplierConnector {
  return Object.freeze({
    startConnection: async (): Promise<StartConnectionResult> => createUnavailableResult(),
    completeConnection: async (): Promise<CompleteConnectionResult> => createUnavailableResult(),
    refreshHealth: async (): Promise<RefreshHealthResult> => createUnavailableResult(),
    executeStreamingRequest: () => emptyStream(),
  })
}
