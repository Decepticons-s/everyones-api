export type SupportedSupplierProvider = 'openai' | 'anthropic' | 'gemini'

export type SupplierConnectorType = 'cliproxy_sidecar'
export type SupplierConnectorRuntime = SupplierConnectorType | 'mock'
export type ConnectorHealthState = 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'cooldown'

export type StartConnectionRequest = Readonly<{
  supplierUserId: string
  provider: SupportedSupplierProvider
}>

export type UnavailableConnectorResult = Readonly<{
  status: 'unavailable'
  reason: 'supplier_connector_not_configured'
}>

export type StartedConnectionResult = Readonly<{
  status: 'started'
  connectorType: SupplierConnectorRuntime
  provider: SupportedSupplierProvider
  authorizationUrl: string
  connectorSessionRef: string
  expiresAt: string
}>

export type StartConnectionResult = UnavailableConnectorResult | StartedConnectionResult

export type CompleteConnectionRequest = Readonly<{
  supplierUserId: string
  provider: SupportedSupplierProvider
  connectorSessionRef: string
}>

export class ConnectorCompletionUnknownError extends Error {
  constructor() {
    super('supplier_connector_completion_unknown')
  }
}

export class ConnectorCompletionNotCompletedError extends Error {
  constructor() {
    super('supplier_connector_completion_not_completed')
  }
}

export type CompleteConnectionResult =
  | UnavailableConnectorResult
  | Readonly<{
      status: 'connected'
      provider: SupportedSupplierProvider
      connectorType: SupplierConnectorType
      connectorAccountRef: string
      encryptedCredentialRef: string
      accountLabel: string
      connectedAt: string
      // Subscription tier (e.g. 'plus', 'pro', 'max') used for pool placement.
      planTier?: string | null
    }>

export type RefreshHealthRequest = Readonly<{
  supplierAccountId: string
  connectorAccountRef: string
  provider: SupportedSupplierProvider
}>

export type RefreshHealthResult =
  | UnavailableConnectorResult
  | Readonly<{
      status: 'checked'
      healthState: ConnectorHealthState
      supportedModels: readonly string[]
      checkedAt: string
      lastTokenRefreshAt: string | null
      cooldownUntil: string | null
      safeMessage?: string
    }>

export type ConnectorChatMessage = Readonly<{
  role: 'system' | 'user' | 'assistant'
  content: string
}>

export type ConnectorJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ConnectorJsonValue[]
  | Readonly<{ [key: string]: ConnectorJsonValue }>

export type ConnectorToolConfig = Readonly<{
  tools?: readonly ConnectorJsonValue[]
  toolChoice?: ConnectorJsonValue
  parallelToolCalls?: boolean
}>

export type ConnectorToolCallDelta = Readonly<{
  index: number
  id?: string
  type?: 'function'
  function?: Readonly<{
    name?: string
    arguments?: string
  }>
}>

export type ExecuteStreamingRequest = Readonly<{
  supplierAccountId: string
  connectorAccountRef: string
  authId: string
  executionSessionId: string
  provider: SupportedSupplierProvider
  model: string
  messages: readonly ConnectorChatMessage[]
  toolConfig?: ConnectorToolConfig
  stream: true
}>

export type ConnectorUsage = Readonly<{
  inputTokens: number
  outputTokens: number
  billableUnits: number
}>

export type ConnectorStreamEvent = Readonly<
  | {
      type: 'first_token'
      occurredAt: string
      upstreamRequestId: string
    }
  | {
      type: 'chunk'
      occurredAt: string
      delta: string
    }
  | {
      type: 'tool_call_delta'
      occurredAt: string
      toolCallDelta: ConnectorToolCallDelta
    }
  | {
      type: 'usage_received'
      occurredAt: string
      usage: ConnectorUsage
    }
  | {
      type: 'completed'
      occurredAt: string
    }
  | {
      type: 'upstream_failed'
      occurredAt: string
      retryable: boolean
      afterFirstToken: boolean
      failureCode: string
      safeMessage: string
    }
>

export type SupplierConnector = Readonly<{
  startConnection: (request: StartConnectionRequest) => Promise<StartConnectionResult>
  // Must be idempotent by connectorSessionRef for safe completion reconcile.
  completeConnection: (request: CompleteConnectionRequest) => Promise<CompleteConnectionResult>
  refreshHealth: (request: RefreshHealthRequest) => Promise<RefreshHealthResult>
  executeStreamingRequest: (request: ExecuteStreamingRequest) => AsyncIterable<ConnectorStreamEvent>
}>
