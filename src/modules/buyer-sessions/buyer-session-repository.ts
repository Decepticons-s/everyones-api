import type { DatabaseClient } from '@/modules/database/postgres'

export type BuyerSessionStatus = 'complete' | 'running' | 'failed' | 'aborted'

export type BuyerSessionRecord = Readonly<{
  id: string
  status: BuyerSessionStatus
  account: string
  tokens: number
  costUsdCents: number
  durationSeconds: number
}>

type BuyerSessionRow = Readonly<{
  id: string
  status: 'started' | 'completed' | 'upstream_failed' | 'client_aborted'
  account: string
  tokens: string | number
  cost_usd_cents: string | number
  duration_seconds: string | number
}>

export type BuyerSessionRepository = Readonly<{
  listRecentBuyerSessions: (buyerUserId: string) => Promise<readonly BuyerSessionRecord[]>
}>

const RECENT_SESSION_LIMIT = 10

export function createBuyerSessionRepository(client: DatabaseClient): BuyerSessionRepository {
  return Object.freeze({
    listRecentBuyerSessions: async (buyerUserId) => {
      const result = await client.query<BuyerSessionRow>(
        `
SELECT
  gateway_requests.id,
  gateway_requests.status,
  COALESCE(supplier_accounts.account_label, COALESCE(gateway_requests.selected_tier, 'unknown') || ' pool') AS account,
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
  ABS(COALESCE((
    SELECT wallet_transactions.amount_usd_cents
    FROM wallet_transactions
    WHERE wallet_transactions.gateway_request_id = gateway_requests.id
      AND wallet_transactions.reason = 'request_charge'
    ORDER BY wallet_transactions.created_at DESC, wallet_transactions.id DESC
    LIMIT 1
  ), 0)) AS cost_usd_cents,
  GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM (COALESCE(gateway_requests.completed_at, gateway_requests.failed_at, gateway_requests.started_at) - gateway_requests.started_at)))::BIGINT
  ) AS duration_seconds
FROM gateway_requests
LEFT JOIN supplier_accounts ON supplier_accounts.id = gateway_requests.supplier_account_id
WHERE gateway_requests.buyer_user_id = $1
ORDER BY gateway_requests.started_at DESC, gateway_requests.id DESC
LIMIT $2
`,
        [buyerUserId, RECENT_SESSION_LIMIT],
      )

      return Object.freeze(result.rows.map(mapBuyerSessionRow))
    },
  })
}

function mapBuyerSessionRow(row: BuyerSessionRow): BuyerSessionRecord {
  return Object.freeze({
    id: row.id,
    status: mapGatewayStatus(row.status),
    account: row.account,
    tokens: toSafeInteger(row.tokens),
    costUsdCents: toSafeInteger(row.cost_usd_cents),
    durationSeconds: toSafeInteger(row.duration_seconds),
  })
}

function mapGatewayStatus(status: BuyerSessionRow['status']): BuyerSessionStatus {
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
    throw new Error('buyer_session_repository_invalid_integer')
  }

  return parsed
}
