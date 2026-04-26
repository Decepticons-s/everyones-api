import type {
  CompleteConnectionRequest,
  CompleteConnectionResult,
  ConnectorStreamEvent,
  ExecuteStreamingRequest,
  RefreshHealthRequest,
  RefreshHealthResult,
  StartConnectionRequest,
  StartConnectionResult,
} from './supplier-connector'

export type CLIProxySidecarClient = Readonly<{
  startConnection: (request: StartConnectionRequest) => Promise<StartConnectionResult>
  completeConnection: (request: CompleteConnectionRequest) => Promise<CompleteConnectionResult>
  refreshHealth: (request: RefreshHealthRequest) => Promise<RefreshHealthResult>
  executeStreamingRequest: (request: ExecuteStreamingRequest) => AsyncIterable<ConnectorStreamEvent>
}>
