import type { SupportedSupplierProvider } from '@/modules/connector/supplier-connector'
import type { DatabaseClient } from '@/modules/database/postgres'

import type { SupplierAccountRecord, SupplierAccountStatus, SupplierConnectorSessionRecord } from './supplier-types'

export const SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR = 'supplier_repository_expected_row'

type SupplierAccountRow = Readonly<{
  id: string
  connector_session_id: string
  supplier_user_id: string
  provider: SupportedSupplierProvider
  plan_tier: string | null
  account_label: string
  connector_type: 'cliproxy_sidecar'
  auth_id: string
  connector_account_ref: string
  encrypted_credential_ref: string | null
  route_weight: number
  status: SupplierAccountStatus
  health_state: 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'cooldown'
  last_health_check_at: Date | string | null
  last_token_refresh_at: Date | string | null
  cooldown_until: Date | string | null
  failure_count_recent: number
  latency_ewma_ms: number | null
  created_at: Date | string
  updated_at: Date | string
  disabled_at: Date | string | null
}>

type SupplierConnectorSessionRow = Readonly<{
  id: string
  supplier_user_id: string
  provider: SupportedSupplierProvider
  connector_type: 'cliproxy_sidecar' | 'mock'
  connector_session_ref: string
  authorization_url: string
  status: 'pending' | 'completing' | 'completion_unknown' | 'completed' | 'expired' | 'failed'
  expires_at: Date | string
  completion_reservation_token: string | null
  completion_reserved_until: Date | string | null
  created_at: Date | string
  updated_at: Date | string
  completed_at: Date | string | null
}>

type SupplierRouteAttemptTelemetryRow = Readonly<{
  id: string
  gateway_request_id: string
  connector_type: 'cliproxy_sidecar' | 'mock'
  status: SupplierRouteAttemptEventType
  routed_at: Date | string
  completed_at: Date | string | null
  failed_at: Date | string | null
  created_at: Date | string
}>

type SupplierUsageEventTelemetryRow = Readonly<{
  id: string
  gateway_request_id: string
  route_attempt_id: string
  event_type: SupplierUsageEventType
  occurred_at: Date | string
  created_at: Date | string
}>

type BuyerPoolAvailabilityRow = Readonly<{
  tier: string
  input_usd_cents_per_1k: string | number
  output_usd_cents_per_1k: string | number
  available_account_count: string | number
}>

type SupplierDashboardSummaryRow = Readonly<{
  payable_balance_usd_cents: string | number
  earned_last_7d_usd_cents: string | number
  platform_fee_last_7d_usd_cents: string | number
  hosted_sessions_last_7d: string | number
  active_account_count: string | number
}>

const ADMIN_SUPPLIER_ACCOUNT_LIMIT = 50

export type CreateConnectorSessionInput = Readonly<{
  id: string
  supplierUserId: string
  provider: SupportedSupplierProvider
  connectorType: 'cliproxy_sidecar' | 'mock'
  connectorSessionRef: string
  authorizationUrl: string
  expiresAt: string
}>

export type CreateSupplierAccountInput = Readonly<{
  id: string
  supplierUserId: string
  provider: SupportedSupplierProvider
  planTier: string | null
  accountLabel: string
  connectorType: 'cliproxy_sidecar'
  authId: string
  connectorAccountRef: string
  encryptedCredentialRef: string | null
  routeWeight?: number
  status: SupplierAccountStatus
}>

export type UpdateSupplierHealthInput = Readonly<{
  id: string
  expectedStatus: SupplierAccountStatus
  status: SupplierAccountStatus
  healthState: 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'cooldown'
  checkedAt: string
  lastTokenRefreshAt: string | null
  cooldownUntil: string | null
}>

export type UpdateAdminSupplierAccountPoolSettingsInput = Readonly<{
  id: string
  accountLabel?: string
  planTier?: string | null
  routeWeight?: number
  disabled?: boolean
}>

export type FinalizeConnectionInput = Readonly<{
  connectorSessionId: string
  completionReservationToken: string
  account: CreateSupplierAccountInput
}>

export type SupplierRouteAttemptEventType = 'routed' | 'completed' | 'upstream_failed' | 'client_aborted'

export type SupplierUsageEventType =
  | 'request_started'
  | 'routed'
  | 'first_token'
  | 'usage_received'
  | 'completed'
  | 'upstream_failed'
  | 'client_aborted'

export type SupplierRouteAttemptTelemetryRecord = Readonly<{
  id: string
  gatewayRequestId: string
  connectorType: 'cliproxy_sidecar' | 'mock'
  status: SupplierRouteAttemptEventType
  routedAt: string
  completedAt: string | null
  failedAt: string | null
  createdAt: string
}>

export type SupplierUsageEventTelemetryRecord = Readonly<{
  id: string
  gatewayRequestId: string
  routeAttemptId: string
  eventType: SupplierUsageEventType
  occurredAt: string
  createdAt: string
}>

export type RoutableSupplierAccount = Readonly<{
  supplierUserId: string
  supplierAccountId: string
  authId: string
}>

export type FindRoutableSupplierAccountInput = Readonly<{
  tier: string
  model: string
}>

export type BuyerPoolAvailabilityRecord = Readonly<{
  tier: string
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  availableAccountCount: number
  status: 'active' | 'idle'
}>

export type SupplierDashboardSummary = Readonly<{
  payableBalanceUsdCents: number
  earnedLast7dUsdCents: number
  platformFeeLast7dUsdCents: number
  hostedSessionsLast7d: number
  activeAccountCount: number
}>

export type GatewayRequestBillingAttributionRecord = Readonly<{
  id: string
  provider: SupportedSupplierProvider
  selectedTier: string
  model: string
  supplierPayoutState: 'pending' | 'settled' | 'unmatched'
}>

export type SupplierUsageAttributionAccount = Readonly<{
  supplierUserId: string
  supplierAccountId: string
  provider: SupportedSupplierProvider
  planTier: string | null
}>

export type SetGatewayRequestUpstreamRequestIdInput = Readonly<{
  gatewayRequestId: string
  supplierUserId: string
  supplierAccountId: string
  upstreamRequestId: string | null
}>

export type SupplierRepository = Readonly<{
  assertSupplierUserCanConnect: (supplierUserId: string) => Promise<void>
  createConnectorSession: (input: CreateConnectorSessionInput) => Promise<SupplierConnectorSessionRecord>
  reserveConnectorSession: (connectorSessionRef: string, supplierUserId: string, provider: SupportedSupplierProvider) => Promise<SupplierConnectorSessionRecord>
  reserveUnknownConnectorSession: (connectorSessionRef: string, supplierUserId: string, provider: SupportedSupplierProvider) => Promise<SupplierConnectorSessionRecord>
  reserveUnknownConnectorSessionById: (connectorSessionId: string) => Promise<SupplierConnectorSessionRecord>
  markConnectorSessionCompletionUnknown: (connectorSessionId: string, completionReservationToken: string) => Promise<void>
  markConnectorSessionCompletionRetryable: (connectorSessionId: string, completionReservationToken: string) => Promise<void>
  failConnectorSession: (connectorSessionId: string, completionReservationToken: string) => Promise<void>
  finalizeConnection: (input: FinalizeConnectionInput) => Promise<SupplierAccountRecord>
  findSupplierAccountById: (id: string) => Promise<SupplierAccountRecord | null>
  listSupplierAccountsByUserId: (supplierUserId: string) => Promise<readonly SupplierAccountRecord[]>
  listAdminSupplierAccounts: () => Promise<readonly SupplierAccountRecord[]>
  updateAdminSupplierAccountPoolSettings: (input: UpdateAdminSupplierAccountPoolSettingsInput) => Promise<SupplierAccountRecord>
  deleteAdminSupplierAccount: (id: string) => Promise<SupplierAccountRecord>
  markSupplierHealthChecking: (id: string, expectedStatus: SupplierAccountStatus) => Promise<SupplierAccountRecord>
  updateSupplierHealth: (input: UpdateSupplierHealthInput) => Promise<SupplierAccountRecord>
  createGatewayRequest: (input: {
    id: string
    supplierUserId: string
    supplierAccountId: string
    buyerUserId: string | null
    buyerApiKeyId: string | null
    selectedTier: string
    selectedAuthId: string
    executionSessionId: string
    provider: SupportedSupplierProvider
    model: string
    startedAt: string
  }) => Promise<void>
  completeGatewayRequest: (gatewayRequestId: string, completedAt: string) => Promise<void>
  setGatewayRequestUpstreamRequestId: (input: SetGatewayRequestUpstreamRequestIdInput) => Promise<void>
  failGatewayRequest: (gatewayRequestId: string, failedAt: string) => Promise<void>
  abortGatewayRequest: (gatewayRequestId: string, abortedAt: string) => Promise<void>
  createRouteAttempt: (input: {
    id: string
    gatewayRequestId: string
    connectorType: 'cliproxy_sidecar' | 'mock'
    routedAt: string
  }) => Promise<void>
  completeRouteAttempt: (routeAttemptId: string, completedAt: string) => Promise<void>
  failRouteAttempt: (routeAttemptId: string, failedAt: string) => Promise<void>
  abortRouteAttempt: (routeAttemptId: string, abortedAt: string) => Promise<void>
  appendUsageEvent: (input: {
    id: string
    gatewayRequestId: string
    routeAttemptId: string
    eventType: 'request_started' | 'routed' | 'first_token' | 'usage_received' | 'completed' | 'upstream_failed' | 'client_aborted'
    occurredAt: string
    payload: Readonly<Record<string, unknown>>
  }) => Promise<void>
  listRouteAttemptsByGatewayRequestId: (gatewayRequestId: string) => Promise<readonly SupplierRouteAttemptTelemetryRecord[]>
  listUsageEventsByGatewayRequestId: (gatewayRequestId: string) => Promise<readonly SupplierUsageEventTelemetryRecord[]>
  findGatewayRequestBillingAttributionByUpstreamRequestId: (upstreamRequestId: string) => Promise<GatewayRequestBillingAttributionRecord | null>
  findSupplierAccountByConnectorAccountRef: (connectorAccountRef: string) => Promise<SupplierUsageAttributionAccount | null>
  markGatewayRequestSupplierPayoutUnmatched: (gatewayRequestId: string) => Promise<void>
  listBuyerPoolAvailability: () => Promise<readonly BuyerPoolAvailabilityRecord[]>
  getSupplierDashboardSummary: (supplierUserId: string, now?: string) => Promise<SupplierDashboardSummary>
  findOneRoutableSupplierAccountForTier: (input: FindRoutableSupplierAccountInput) => Promise<RoutableSupplierAccount | null>
}>

export function createSupplierRepository(client: DatabaseClient): SupplierRepository {
  return Object.freeze({
    assertSupplierUserCanConnect: async (supplierUserId) => {
      const result = await client.query<{ exists: boolean }>(
        `
SELECT EXISTS (
  SELECT 1
  FROM user_roles
  INNER JOIN users ON users.id = user_roles.user_id
  WHERE user_roles.user_id = $1
    AND user_roles.role_id = '00000000-0000-0000-0000-000000000002'
    AND users.status = 'active'
) AS exists
`,
        [supplierUserId],
      )

      if (!result.rows[0]?.exists) {
        throw new Error('supplier_user_not_authorized')
      }
    },
    createConnectorSession: async (input) => {
      const result = await client.query<SupplierConnectorSessionRow>(
        `
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at
)
VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
RETURNING *
`,
        [input.id, input.supplierUserId, input.provider, input.connectorType, input.connectorSessionRef, input.authorizationUrl, input.expiresAt],
      )

      return mapConnectorSessionRow(requireSingleRow(result.rows))
    },
    reserveConnectorSession: async (connectorSessionRef, supplierUserId, provider) => {
      const completionReservationToken = crypto.randomUUID()
      const result = await client.query<SupplierConnectorSessionRow>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'completing',
  completion_reservation_token = $4,
  completion_reserved_until = NOW() + INTERVAL '5 minutes',
  updated_at = NOW()
WHERE id = (
  SELECT id
  FROM supplier_connector_sessions
  WHERE connector_session_ref = $1
    AND supplier_user_id = $2
    AND provider = $3
    AND expires_at > NOW()
    AND (
      status = 'pending'
      OR (status = 'completing' AND completion_reserved_until < NOW())
    )
  FOR UPDATE
)
RETURNING *
`,
        [connectorSessionRef, supplierUserId, provider, completionReservationToken],
      )
      const row = result.rows[0]

      if (!row) {
        throw new Error('supplier_connector_session_not_found')
      }

      return mapConnectorSessionRow(row)
    },
    reserveUnknownConnectorSession: async (connectorSessionRef, supplierUserId, provider) => {
      const completionReservationToken = crypto.randomUUID()
      const result = await client.query<SupplierConnectorSessionRow>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'completing',
  completion_reservation_token = $4,
  completion_reserved_until = NOW() + INTERVAL '5 minutes',
  updated_at = NOW()
WHERE id = (
  SELECT id
  FROM supplier_connector_sessions
  WHERE connector_session_ref = $1
    AND supplier_user_id = $2
    AND provider = $3
    AND status = 'completion_unknown'
    AND expires_at > NOW()
  FOR UPDATE
)
RETURNING *
`,
        [connectorSessionRef, supplierUserId, provider, completionReservationToken],
      )
      const row = result.rows[0]

      if (!row) {
        throw new Error('supplier_connector_session_not_found')
      }

      return mapConnectorSessionRow(row)
    },
    reserveUnknownConnectorSessionById: async (connectorSessionId) => {
      const completionReservationToken = crypto.randomUUID()
      const result = await client.query<SupplierConnectorSessionRow>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'completing',
  completion_reservation_token = $2,
  completion_reserved_until = NOW() + INTERVAL '5 minutes',
  updated_at = NOW()
WHERE id = (
  SELECT id
  FROM supplier_connector_sessions
  WHERE id = $1
    AND status = 'completion_unknown'
    AND expires_at > NOW()
  FOR UPDATE
)
RETURNING *
`,
        [connectorSessionId, completionReservationToken],
      )
      const row = result.rows[0]

      if (!row) {
        throw new Error('supplier_connector_session_not_found')
      }

      return mapConnectorSessionRow(row)
    },
    markConnectorSessionCompletionUnknown: async (connectorSessionId, completionReservationToken) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'completion_unknown',
  completion_reservation_token = NULL,
  completion_reserved_until = NULL,
  updated_at = NOW()
WHERE id = $1
  AND completion_reservation_token = $2
  AND status = 'completing'
  AND completion_reserved_until >= NOW()
RETURNING id
`,
        [connectorSessionId, completionReservationToken],
      )

      if (result.rows.length === 0) {
        throw new Error('supplier_connector_session_not_found')
      }
    },
    markConnectorSessionCompletionRetryable: async (connectorSessionId, completionReservationToken) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'pending',
  completion_reservation_token = NULL,
  completion_reserved_until = NULL,
  updated_at = NOW()
WHERE id = $1
  AND completion_reservation_token = $2
  AND status = 'completing'
  AND completion_reserved_until >= NOW()
RETURNING id
`,
        [connectorSessionId, completionReservationToken],
      )

      if (result.rows.length === 0) {
        throw new Error('supplier_connector_session_not_found')
      }
    },
    failConnectorSession: async (connectorSessionId, completionReservationToken) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE supplier_connector_sessions
SET
  status = 'failed',
  completion_reservation_token = NULL,
  completion_reserved_until = NULL,
  updated_at = NOW()
WHERE id = $1
  AND completion_reservation_token = $2
  AND status = 'completing'
  AND completion_reserved_until >= NOW()
RETURNING id
`,
        [connectorSessionId, completionReservationToken],
      )

      if (result.rows.length === 0) {
        throw new Error('supplier_connector_session_not_found')
      }
    },
    finalizeConnection: async (input) => {
      await client.query('BEGIN')

      try {
        await lockCompletingConnectorSession(
          client,
          input.connectorSessionId,
          input.completionReservationToken,
          input.account.supplierUserId,
          input.account.provider,
        )
        const account = await createSupplierAccount(client, input.connectorSessionId, input.account)
        await client.query(
          `
UPDATE supplier_connector_sessions
SET
  status = 'completed',
  completion_reservation_token = NULL,
  completion_reserved_until = NULL,
  completed_at = NOW(),
  updated_at = NOW()
WHERE id = $1
`,
          [input.connectorSessionId],
        )
        await client.query('COMMIT')

        return account
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          throw new AggregateError([normalizeError(error), normalizeError(rollbackError)], 'supplier_finalize_rollback_failed')
        }

        throw normalizeError(error)
      }
    },
    findSupplierAccountById: async (id) => {
      const result = await client.query<SupplierAccountRow>('SELECT * FROM supplier_accounts WHERE id = $1', [id])
      const row = result.rows[0]

      return row ? mapSupplierAccountRow(row) : null
    },
    listSupplierAccountsByUserId: async (supplierUserId) => {
      const result = await client.query<SupplierAccountRow>(
        `
SELECT *
FROM supplier_accounts
WHERE supplier_user_id = $1
  AND status <> 'revoked'
ORDER BY created_at, id
`,
        [supplierUserId],
      )

      return result.rows.map((row) => mapSupplierAccountRow(row))
    },
    listAdminSupplierAccounts: async () => {
      const result = await client.query<SupplierAccountRow>(
        `
SELECT
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  plan_tier,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  route_weight,
  status,
  health_state,
  last_health_check_at,
  last_token_refresh_at,
  cooldown_until,
  failure_count_recent,
  latency_ewma_ms,
  created_at,
  updated_at,
  disabled_at
FROM supplier_accounts
WHERE status <> 'revoked'
ORDER BY updated_at DESC, id DESC
LIMIT $1
`,
        [ADMIN_SUPPLIER_ACCOUNT_LIMIT],
      )

      return Object.freeze(result.rows.map((row) => mapSupplierAccountRow(row)))
    },
    updateAdminSupplierAccountPoolSettings: async (input) => {
      const hasPlanTier = Object.prototype.hasOwnProperty.call(input, 'planTier')
      const result = await client.query<SupplierAccountRow>(
        `
UPDATE supplier_accounts
SET
  account_label = COALESCE($2::text, account_label),
  plan_tier = CASE WHEN $3::boolean THEN $4::text ELSE plan_tier END,
  route_weight = COALESCE($5::integer, route_weight),
  status = CASE
    WHEN $6::boolean IS NULL THEN status
    WHEN $6::boolean THEN 'disabled'
    WHEN health_state IN ('healthy', 'degraded') THEN 'active'
    ELSE 'connected'
  END,
  disabled_at = CASE
    WHEN $6::boolean IS NULL THEN disabled_at
    WHEN $6::boolean THEN COALESCE(disabled_at, NOW())
    ELSE NULL
  END,
  cooldown_until = CASE WHEN $6::boolean = FALSE THEN NULL ELSE cooldown_until END,
  failure_count_recent = CASE WHEN $6::boolean = FALSE THEN 0 ELSE failure_count_recent END,
  updated_at = NOW()
WHERE id = $1
  AND status <> 'revoked'
RETURNING *
`,
        [
          input.id,
          input.accountLabel ?? null,
          hasPlanTier,
          input.planTier ?? null,
          input.routeWeight ?? null,
          input.disabled ?? null,
        ],
      )
      const row = result.rows[0]

      if (row) {
        return mapSupplierAccountRow(row)
      }

      const existing = await client.query<Readonly<{ status: SupplierAccountStatus }>>(
        'SELECT status FROM supplier_accounts WHERE id = $1',
        [input.id],
      )

      if (!existing.rows[0]) {
        throw new Error('supplier_account_not_found')
      }

      throw new Error('invalid_supplier_status_transition')
    },
    deleteAdminSupplierAccount: async (id) => {
      const result = await client.query<SupplierAccountRow>(
        `
DELETE FROM supplier_accounts
WHERE id = $1
RETURNING *
`,
        [id],
      )
      const row = result.rows[0]

      if (row) {
        return mapSupplierAccountRow(row)
      }

      const existing = await client.query<Readonly<{ status: SupplierAccountStatus }>>(
        'SELECT status FROM supplier_accounts WHERE id = $1',
        [id],
      )

      if (!existing.rows[0]) {
        throw new Error('supplier_account_not_found')
      }

      throw new Error('supplier_account_not_found')
    },
    markSupplierHealthChecking: async (id, expectedStatus) => {
      const result = await client.query<SupplierAccountRow>(
        `
UPDATE supplier_accounts
SET status = 'health_checking', updated_at = NOW()
WHERE id = $1
  AND status = $2
RETURNING *
`,
        [id, expectedStatus],
      )

      return mapSupplierAccountRow(requireSingleRow(result.rows))
    },
    updateSupplierHealth: async (input) => {
      const result = await client.query<SupplierAccountRow>(
        `
UPDATE supplier_accounts
SET
  status = $2,
  health_state = $3,
  last_health_check_at = $4,
  last_token_refresh_at = $5,
  cooldown_until = $6,
  updated_at = NOW()
WHERE id = $1
  AND status = $7
RETURNING *
`,
        [input.id, input.status, input.healthState, input.checkedAt, input.lastTokenRefreshAt, input.cooldownUntil, input.expectedStatus],
      )

      return mapSupplierAccountRow(requireSingleRow(result.rows))
    },
    createGatewayRequest: async (input) => {
      await client.query(
        `
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  buyer_user_id,
  buyer_api_key_id,
  selected_tier,
  selected_auth_id,
  execution_session_id,
  provider,
  model,
  status,
  started_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'started', $11)
`,
        [
          input.id,
          input.supplierUserId,
          input.supplierAccountId,
          input.buyerUserId,
          input.buyerApiKeyId,
          input.selectedTier,
          input.selectedAuthId,
          input.executionSessionId,
          input.provider,
          input.model,
          input.startedAt,
        ],
      )
    },
    completeGatewayRequest: async (gatewayRequestId, completedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE gateway_requests
SET status = 'completed', completed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [gatewayRequestId, completedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    setGatewayRequestUpstreamRequestId: async (input) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE gateway_requests
SET upstream_request_id = $4,
    updated_at = NOW()
WHERE id = $1
  AND supplier_user_id = $2
  AND supplier_account_id = $3
RETURNING id
`,
        [input.gatewayRequestId, input.supplierUserId, input.supplierAccountId, input.upstreamRequestId],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    failGatewayRequest: async (gatewayRequestId, failedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE gateway_requests
SET status = 'upstream_failed', failed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [gatewayRequestId, failedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    abortGatewayRequest: async (gatewayRequestId, abortedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE gateway_requests
SET status = 'client_aborted', failed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [gatewayRequestId, abortedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    createRouteAttempt: async (input) => {
      await client.query(
        `
INSERT INTO route_attempts (
  id,
  gateway_request_id,
  connector_type,
  status,
  routed_at
)
VALUES ($1, $2, $3, 'routed', $4)
`,
        [input.id, input.gatewayRequestId, input.connectorType, input.routedAt],
      )
    },
    completeRouteAttempt: async (routeAttemptId, completedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE route_attempts
SET status = 'completed', completed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [routeAttemptId, completedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    failRouteAttempt: async (routeAttemptId, failedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE route_attempts
SET status = 'upstream_failed', failed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [routeAttemptId, failedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    abortRouteAttempt: async (routeAttemptId, abortedAt) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE route_attempts
SET status = 'client_aborted', failed_at = $2, updated_at = NOW()
WHERE id = $1
RETURNING id
`,
        [routeAttemptId, abortedAt],
      )

      if (result.rows.length === 0) {
        throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
      }
    },
    appendUsageEvent: async (input) => {
      await client.query(
        `
INSERT INTO usage_events (
  id,
  gateway_request_id,
  route_attempt_id,
  event_type,
  occurred_at,
  payload
)
VALUES ($1, $2, $3, $4, $5, $6::jsonb)
`,
        [input.id, input.gatewayRequestId, input.routeAttemptId, input.eventType, input.occurredAt, JSON.stringify(input.payload)],
      )
    },
    listRouteAttemptsByGatewayRequestId: async (gatewayRequestId) => {
      assertGatewayRequestId(gatewayRequestId)

      const result = await client.query<SupplierRouteAttemptTelemetryRow>(
        `
SELECT
  id,
  gateway_request_id,
  connector_type,
  status,
  routed_at,
  completed_at,
  failed_at,
  created_at
FROM route_attempts
WHERE gateway_request_id = $1
ORDER BY created_at, id
`,
        [gatewayRequestId],
      )

      return Object.freeze(result.rows.map((row) => mapRouteAttemptTelemetryRow(row)))
    },
    listUsageEventsByGatewayRequestId: async (gatewayRequestId) => {
      assertGatewayRequestId(gatewayRequestId)

      const result = await client.query<SupplierUsageEventTelemetryRow>(
        `
SELECT
  id,
  gateway_request_id,
  route_attempt_id,
  event_type,
  occurred_at,
  created_at
FROM usage_events
WHERE gateway_request_id = $1
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`,
        [gatewayRequestId],
      )

      return Object.freeze(result.rows.map((row) => mapUsageEventTelemetryRow(row)))
    },
    findGatewayRequestBillingAttributionByUpstreamRequestId: async (upstreamRequestId) => {
      const result = await client.query<
        Readonly<{
          id: string
          provider: SupportedSupplierProvider
          selected_tier: string
          model: string
          supplier_payout_state: 'pending' | 'settled' | 'unmatched'
        }>
      >(
        `
SELECT id, provider, selected_tier, model, supplier_payout_state
FROM gateway_requests
WHERE upstream_request_id = $1
LIMIT 1
`,
        [upstreamRequestId],
      )
      const row = result.rows[0]

      if (!row) {
        return null
      }

      return Object.freeze({
        id: row.id,
        provider: row.provider,
        selectedTier: row.selected_tier,
        model: row.model,
        supplierPayoutState: row.supplier_payout_state,
      })
    },
    findSupplierAccountByConnectorAccountRef: async (connectorAccountRef) => {
      const result = await client.query<Readonly<{ id: string; supplier_user_id: string; provider: SupportedSupplierProvider; plan_tier: string | null }>>(
        `
SELECT id, supplier_user_id, provider, plan_tier
FROM supplier_accounts
WHERE connector_account_ref = $1
LIMIT 1
`,
        [connectorAccountRef],
      )
      const row = result.rows[0]

      if (!row) {
        return null
      }

      return Object.freeze({
        supplierUserId: row.supplier_user_id,
        supplierAccountId: row.id,
        provider: row.provider,
        planTier: row.plan_tier,
      })
    },
    markGatewayRequestSupplierPayoutUnmatched: async (gatewayRequestId) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE gateway_requests
SET supplier_payout_state = 'unmatched',
    updated_at = NOW()
WHERE id = $1
  AND supplier_payout_state = 'pending'
RETURNING id
`,
        [gatewayRequestId],
      )

      if (result.rows.length === 0) {
        return
      }
    },
    listBuyerPoolAvailability: async () => {
      const result = await client.query<BuyerPoolAvailabilityRow>(
        `
SELECT
  pool_tier_pricing.tier,
  pool_tier_pricing.input_usd_cents_per_1k,
  pool_tier_pricing.output_usd_cents_per_1k,
  COUNT(supplier_accounts.id) AS available_account_count
FROM pool_tier_pricing
LEFT JOIN supplier_accounts ON supplier_accounts.plan_tier = pool_tier_pricing.tier
  AND supplier_accounts.status = 'active'
  AND supplier_accounts.health_state IN ('healthy', 'degraded')
  AND supplier_accounts.route_weight > 0
  AND (supplier_accounts.cooldown_until IS NULL OR supplier_accounts.cooldown_until <= NOW())
  AND EXISTS (
    SELECT 1
    FROM users
    WHERE users.id = supplier_accounts.supplier_user_id
      AND users.status = 'active'
  )
  AND EXISTS (
    SELECT 1
    FROM user_roles
    WHERE user_roles.user_id = supplier_accounts.supplier_user_id
      AND user_roles.role_id = '00000000-0000-0000-0000-000000000002'
  )
WHERE pool_tier_pricing.status = 'active'
GROUP BY
  pool_tier_pricing.tier,
  pool_tier_pricing.input_usd_cents_per_1k,
  pool_tier_pricing.output_usd_cents_per_1k
ORDER BY
  CASE pool_tier_pricing.tier
    WHEN 'plus' THEN 0
    WHEN 'pro' THEN 1
    WHEN 'max' THEN 2
    ELSE 999
  END,
  pool_tier_pricing.tier
`,
      )

      return Object.freeze(result.rows.map(mapBuyerPoolAvailabilityRow))
    },
    getSupplierDashboardSummary: async (supplierUserId, now = new Date().toISOString()) => {
      const result = await client.query<SupplierDashboardSummaryRow>(
        `
WITH params AS (
  SELECT $1::uuid AS supplier_user_id, $2::timestamptz AS now_at
), wallet_summary AS (
  SELECT COALESCE(SUM(wallets.balance_usd_cents), 0) AS payable_balance_usd_cents
  FROM wallets
  INNER JOIN params ON params.supplier_user_id = wallets.user_id
  WHERE wallets.wallet_type = 'supplier_payable'
    AND wallets.currency = 'USD'
    AND wallets.status = 'active'
), recent_payouts AS (
  SELECT
    wallet_transactions.gateway_request_id,
    wallet_transactions.amount_usd_cents,
    COALESCE(NULLIF(pool_tier_pricing.supplier_share_pct, 0), 70.00) AS supplier_share_pct
  FROM wallet_transactions
  INNER JOIN wallets ON wallets.id = wallet_transactions.wallet_id
  INNER JOIN params ON params.supplier_user_id = wallets.user_id
  INNER JOIN gateway_requests ON gateway_requests.id = wallet_transactions.gateway_request_id
    AND gateway_requests.supplier_user_id = params.supplier_user_id
  LEFT JOIN pool_tier_pricing ON pool_tier_pricing.tier = gateway_requests.selected_tier
  WHERE wallets.wallet_type = 'supplier_payable'
    AND wallets.currency = 'USD'
    AND wallet_transactions.reason = 'supplier_payout'
    AND wallet_transactions.amount_usd_cents > 0
    AND wallet_transactions.created_at >= params.now_at - INTERVAL '7 days'
    AND wallet_transactions.created_at <= params.now_at
), earnings_summary AS (
  SELECT
    COALESCE(SUM(amount_usd_cents), 0) AS earned_last_7d_usd_cents,
    COALESCE(SUM(ROUND(amount_usd_cents * (100 - supplier_share_pct) / supplier_share_pct)), 0) AS platform_fee_last_7d_usd_cents,
    COUNT(DISTINCT gateway_request_id) AS hosted_sessions_last_7d
  FROM recent_payouts
), account_summary AS (
  SELECT COUNT(*) AS active_account_count
  FROM supplier_accounts
  INNER JOIN params ON params.supplier_user_id = supplier_accounts.supplier_user_id
  WHERE supplier_accounts.status = 'active'
)
SELECT
  wallet_summary.payable_balance_usd_cents,
  earnings_summary.earned_last_7d_usd_cents,
  earnings_summary.platform_fee_last_7d_usd_cents,
  earnings_summary.hosted_sessions_last_7d,
  account_summary.active_account_count
FROM wallet_summary
CROSS JOIN earnings_summary
CROSS JOIN account_summary
`,
        [supplierUserId, now],
      )

      return mapSupplierDashboardSummaryRow(requireSingleRow(result.rows))
    },
    findOneRoutableSupplierAccountForTier: async (input) => {
      const result = await client.query<Readonly<{ supplier_user_id: string; supplier_account_id: string; auth_id: string }>>(
        `
SELECT
  supplier_accounts.supplier_user_id,
  supplier_accounts.id AS supplier_account_id,
  supplier_accounts.auth_id
FROM supplier_accounts
INNER JOIN model_catalog ON model_catalog.model_name = $2
  AND model_catalog.provider = supplier_accounts.provider
  AND model_catalog.status = 'active'
WHERE supplier_accounts.plan_tier = $1
  AND supplier_accounts.status = 'active'
  AND supplier_accounts.health_state IN ('healthy', 'degraded')
  AND supplier_accounts.route_weight > 0
  AND (supplier_accounts.cooldown_until IS NULL OR supplier_accounts.cooldown_until <= NOW())
  AND EXISTS (
    SELECT 1
    FROM users
    WHERE users.id = supplier_accounts.supplier_user_id
      AND users.status = 'active'
  )
  AND EXISTS (
    SELECT 1
    FROM user_roles
    WHERE user_roles.user_id = supplier_accounts.supplier_user_id
      AND user_roles.role_id = '00000000-0000-0000-0000-000000000002'
  )
ORDER BY
  CASE supplier_accounts.health_state
    WHEN 'healthy' THEN 0
    WHEN 'degraded' THEN 1
    ELSE 999
  END,
  supplier_accounts.route_weight DESC,
  supplier_accounts.created_at,
  supplier_accounts.id
LIMIT 1
`,
        [input.tier, input.model],
      )
      const row = result.rows[0]

      if (!row) {
        return null
      }

      return Object.freeze({
        supplierUserId: row.supplier_user_id,
        supplierAccountId: row.supplier_account_id,
        authId: row.auth_id,
      })
    },
  })
}

async function lockCompletingConnectorSession(
  client: DatabaseClient,
  connectorSessionId: string,
  completionReservationToken: string,
  supplierUserId: string,
  provider: SupportedSupplierProvider,
): Promise<SupplierConnectorSessionRecord> {
  const result = await client.query<SupplierConnectorSessionRow>(
    `
SELECT *
FROM supplier_connector_sessions
WHERE id = $1
  AND completion_reservation_token = $2
  AND supplier_user_id = $3
  AND provider = $4
  AND status = 'completing'
  AND expires_at > NOW()
  AND completion_reserved_until >= NOW()
FOR UPDATE
`,
    [connectorSessionId, completionReservationToken, supplierUserId, provider],
  )
  const row = result.rows[0]

  if (!row) {
    throw new Error('supplier_connector_session_not_found')
  }

  return mapConnectorSessionRow(row)
}

async function createSupplierAccount(
  client: DatabaseClient,
  connectorSessionId: string,
  input: CreateSupplierAccountInput,
): Promise<SupplierAccountRecord> {
  const result = await client.query<SupplierAccountRow>(
    `
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  plan_tier,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state,
  route_weight
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'unknown', $12)
RETURNING *
`,
    [
      input.id,
      connectorSessionId,
      input.supplierUserId,
      input.provider,
      input.planTier,
      input.accountLabel,
      input.connectorType,
      input.authId,
      input.connectorAccountRef,
      input.encryptedCredentialRef,
      input.status,
      input.routeWeight ?? 100,
    ],
  )

  return mapSupplierAccountRow(requireSingleRow(result.rows))
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function requireSingleRow<Row>(rows: readonly Row[]): Row {
  const row = rows[0]

  if (!row) {
    throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
  }

  return row
}

function mapConnectorSessionRow(row: SupplierConnectorSessionRow): SupplierConnectorSessionRecord {
  return Object.freeze({
    id: row.id,
    supplierUserId: row.supplier_user_id,
    provider: row.provider,
    connectorType: row.connector_type,
    connectorSessionRef: row.connector_session_ref,
    authorizationUrl: row.authorization_url,
    status: row.status,
    expiresAt: toIsoString(row.expires_at),
    completionReservationToken: row.completion_reservation_token,
    completionReservedUntil: row.completion_reserved_until ? toIsoString(row.completion_reserved_until) : null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    completedAt: row.completed_at ? toIsoString(row.completed_at) : null,
  })
}

function mapSupplierAccountRow(row: SupplierAccountRow): SupplierAccountRecord {
  return Object.freeze({
    id: row.id,
    connectorSessionId: row.connector_session_id,
    supplierUserId: row.supplier_user_id,
    provider: row.provider,
    planTier: row.plan_tier ?? null,
    accountLabel: row.account_label,
    connectorType: row.connector_type,
    authId: row.auth_id,
    connectorAccountRef: row.connector_account_ref,
    encryptedCredentialRef: row.encrypted_credential_ref,
    routeWeight: row.route_weight,
    status: row.status,
    healthState: row.health_state,
    lastHealthCheckAt: row.last_health_check_at ? toIsoString(row.last_health_check_at) : null,
    lastTokenRefreshAt: row.last_token_refresh_at ? toIsoString(row.last_token_refresh_at) : null,
    cooldownUntil: row.cooldown_until ? toIsoString(row.cooldown_until) : null,
    failureCountRecent: row.failure_count_recent,
    latencyEwmaMs: row.latency_ewma_ms,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    disabledAt: row.disabled_at ? toIsoString(row.disabled_at) : null,
  })
}

function mapRouteAttemptTelemetryRow(row: SupplierRouteAttemptTelemetryRow): SupplierRouteAttemptTelemetryRecord {
  return Object.freeze({
    id: row.id,
    gatewayRequestId: row.gateway_request_id,
    connectorType: row.connector_type,
    status: row.status,
    routedAt: toIsoString(row.routed_at),
    completedAt: row.completed_at ? toIsoString(row.completed_at) : null,
    failedAt: row.failed_at ? toIsoString(row.failed_at) : null,
    createdAt: toIsoString(row.created_at),
  })
}

function mapUsageEventTelemetryRow(row: SupplierUsageEventTelemetryRow): SupplierUsageEventTelemetryRecord {
  return Object.freeze({
    id: row.id,
    gatewayRequestId: row.gateway_request_id,
    routeAttemptId: row.route_attempt_id,
    eventType: row.event_type,
    occurredAt: toIsoString(row.occurred_at),
    createdAt: toIsoString(row.created_at),
  })
}

function mapBuyerPoolAvailabilityRow(row: BuyerPoolAvailabilityRow): BuyerPoolAvailabilityRecord {
  const availableAccountCount = toSafeInteger(row.available_account_count)

  return Object.freeze({
    tier: row.tier,
    inputUsdCentsPer1k: toSafeInteger(row.input_usd_cents_per_1k),
    outputUsdCentsPer1k: toSafeInteger(row.output_usd_cents_per_1k),
    availableAccountCount,
    status: availableAccountCount > 0 ? 'active' : 'idle',
  })
}

function mapSupplierDashboardSummaryRow(row: SupplierDashboardSummaryRow): SupplierDashboardSummary {
  return Object.freeze({
    payableBalanceUsdCents: toSafeInteger(row.payable_balance_usd_cents),
    earnedLast7dUsdCents: toSafeInteger(row.earned_last_7d_usd_cents),
    platformFeeLast7dUsdCents: toSafeInteger(row.platform_fee_last_7d_usd_cents),
    hostedSessionsLast7d: toSafeInteger(row.hosted_sessions_last_7d),
    activeAccountCount: toSafeInteger(row.active_account_count),
  })
}

const PROJECT_UUID_LIKE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertGatewayRequestId(gatewayRequestId: string): void {
  if (!PROJECT_UUID_LIKE_PATTERN.test(gatewayRequestId)) {
    throw new Error('supplier_repository_invalid_gateway_request_id')
  }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function toSafeInteger(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number(value)

  if (!Number.isSafeInteger(parsed)) {
    throw new Error('supplier_repository_invalid_integer')
  }

  return parsed
}
