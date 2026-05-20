import type { DatabaseClient } from '@/modules/database/postgres'

export type SupplierSessionStatus = 'complete' | 'running' | 'failed' | 'aborted'

export type SupplierSessionRecord = Readonly<{
  id: string
  status: SupplierSessionStatus
  buyer: string
  tokens: number
  earnedUsdCents: number
  durationSeconds: number
}>

type SupplierSessionRow = Readonly<{
  id: string
  status: 'started' | 'completed' | 'upstream_failed' | 'client_aborted'
  buyer: string
  tokens: string | number
  earned_usd_cents: string | number
  duration_seconds: string | number
}>

export type SupplierSessionRepository = Readonly<{
  listRecentSupplierSessions: (supplierUserId: string) => Promise<readonly SupplierSessionRecord[]>
}>

const RECENT_SESSION_LIMIT = 10

export function createSupplierSessionRepository(client: DatabaseClient): SupplierSessionRepository {
  return Object.freeze({
    listRecentSupplierSessions: async (supplierUserId) => {
      const result = await client.query<SupplierSessionRow>(
        `
SELECT
  gateway_requests.id,
  gateway_requests.status,
  COALESCE(NULLIF(users.display_name, ''), 'Unknown buyer') AS buyer,
  COALESCE((
    SELECT
      CASE
        WHEN (usage_events.payload ->> 'inputTokens') ~ '^[0-9]+$' THEN (usage_events.payload ->> 'inputTokens')::BIGINT
        ELSE 0
      END
      + CASE
        WHEN (usage_events.payload ->> 'outputTokens') ~ '^[0-9]+$' THEN (usage_events.payload ->> 'outputTokens')::BIGINT
        ELSE 0
      END
    FROM usage_events
    WHERE usage_events.gateway_request_id = gateway_requests.id
      AND usage_events.event_type = 'usage_received'
    ORDER BY usage_events.occurred_at DESC, usage_events.created_at DESC, usage_events.id DESC
    LIMIT 1
  ), 0) AS tokens,
  COALESCE((
    SELECT wallet_transactions.amount_usd_cents
    FROM wallet_transactions
    INNER JOIN wallets ON wallets.id = wallet_transactions.wallet_id
    WHERE wallet_transactions.gateway_request_id = gateway_requests.id
      AND wallet_transactions.reason = 'supplier_payout'
      AND wallet_transactions.amount_usd_cents > 0
      AND wallets.user_id = $1
      AND wallets.wallet_type = 'supplier_payable'
      AND wallets.currency = 'USD'
      AND wallets.status = 'active'
    ORDER BY wallet_transactions.created_at DESC, wallet_transactions.id DESC
    LIMIT 1
  ), 0) AS earned_usd_cents,
  GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM (COALESCE(gateway_requests.completed_at, gateway_requests.failed_at, gateway_requests.started_at) - gateway_requests.started_at)))::BIGINT
  ) AS duration_seconds
FROM gateway_requests
LEFT JOIN users ON users.id = gateway_requests.buyer_user_id
WHERE gateway_requests.supplier_user_id = $1
ORDER BY gateway_requests.started_at DESC, gateway_requests.id DESC
LIMIT $2
`,
        [supplierUserId, RECENT_SESSION_LIMIT],
      )

      return Object.freeze(result.rows.map(mapSupplierSessionRow))
    },
  })
}

function mapSupplierSessionRow(row: SupplierSessionRow): SupplierSessionRecord {
  return Object.freeze({
    id: row.id,
    status: mapGatewayStatus(row.status),
    buyer: row.buyer,
    tokens: toSafeInteger(row.tokens),
    earnedUsdCents: toSafeInteger(row.earned_usd_cents),
    durationSeconds: toSafeInteger(row.duration_seconds),
  })
}

function mapGatewayStatus(status: SupplierSessionRow['status']): SupplierSessionStatus {
  if (status === 'completed') {
    return 'complete'
  }

  if (status === 'started') {
    return 'running'
  }

  if (status === 'client_aborted') {
    return 'aborted'
  }

  return 'failed'
}

function toSafeInteger(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number(value)

  if (!Number.isSafeInteger(parsed)) {
    throw new Error('supplier_session_repository_invalid_integer')
  }

  return parsed
}
