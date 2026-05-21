import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createBuyerSessionRepository } from '@/modules/buyer-sessions/buyer-session-repository'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function createUserWithRole(database: PGlite, userId: string, roleId: string): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
    [userId, `${userId}@example.com`, `User ${userId}`],
  )

  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, $2)
`,
    [userId, roleId],
  )
}

async function seedSupplierAccount(database: PGlite, supplierUserId: string, supplierAccountId: string, accountLabel: string): Promise<void> {
  await database.query(
    `
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at,
  completed_at
)
VALUES ($1, $2, 'openai', 'cliproxy_sidecar', $3, 'https://connector.example/session', 'completed', NOW() + INTERVAL '1 hour', NOW())
`,
    ['50000000-0000-4000-8000-000000000701', supplierUserId, `session-${supplierAccountId}`],
  )

  await database.query(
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
  health_state
)
VALUES ($1, '50000000-0000-4000-8000-000000000701', $2, 'openai', 'pro', $3, 'cliproxy_sidecar', $4, $4, NULL, 'active', 'healthy')
`,
    [supplierAccountId, supplierUserId, accountLabel, `connector-${supplierAccountId}`],
  )
}

describe('buyer session repository', () => {
  test('lists recent buyer sessions with tokens cost account and duration', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-4000-8000-000000000701'
    const otherBuyerUserId = '10000000-0000-4000-8000-000000000702'
    const supplierUserId = '20000000-0000-4000-8000-000000000701'
    const supplierAccountId = '30000000-0000-4000-8000-000000000701'

    await createUserWithRole(database, buyerUserId, '00000000-0000-0000-0000-000000000001')
    await createUserWithRole(database, otherBuyerUserId, '00000000-0000-0000-0000-000000000001')
    await createUserWithRole(database, supplierUserId, '00000000-0000-0000-0000-000000000002')
    await seedSupplierAccount(database, supplierUserId, supplierAccountId, 'pro-account-7b21')

    await database.query(
      `
INSERT INTO wallets (id, user_id, wallet_type, currency, balance_usd_cents, status)
VALUES ($1, $2, 'buyer_cash', 'USD', 10000, 'active')
`,
      ['40000000-0000-4000-8000-000000000701', buyerUserId],
    )

    await database.query(
      `
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  buyer_user_id,
  selected_tier,
  provider,
  model,
  status,
  started_at,
  completed_at,
  failed_at
)
VALUES
  ($1, $4, $5, $6, 'pro', 'openai', 'gpt-4o', 'completed', '2026-05-20T10:00:00.000Z', '2026-05-20T10:01:05.000Z', NULL),
  ($2, $4, $5, $6, 'pro', 'openai', 'gpt-4o', 'upstream_failed', '2026-05-20T09:00:00.000Z', NULL, '2026-05-20T09:00:04.000Z'),
  ($3, $4, $5, $7, 'pro', 'openai', 'gpt-4o', 'completed', '2026-05-20T08:00:00.000Z', '2026-05-20T08:00:10.000Z', NULL)
`,
      [
        '90000000-0000-4000-8000-000000000701',
        '90000000-0000-4000-8000-000000000702',
        '90000000-0000-4000-8000-000000000703',
        supplierUserId,
        supplierAccountId,
        buyerUserId,
        otherBuyerUserId,
      ],
    )

    await database.query(
      `
INSERT INTO route_attempts (id, gateway_request_id, connector_type, status, routed_at, completed_at)
VALUES ($1, $2, 'cliproxy_sidecar', 'completed', '2026-05-20T10:00:01.000Z', '2026-05-20T10:01:05.000Z')
`,
      ['60000000-0000-4000-8000-000000000701', '90000000-0000-4000-8000-000000000701'],
    )

    await database.query(
      `
INSERT INTO usage_events (id, gateway_request_id, route_attempt_id, event_type, occurred_at, payload)
VALUES ($1, $2, $3, 'usage_received', '2026-05-20T10:01:04.000Z', $4::jsonb)
`,
      [
        '61000000-0000-4000-8000-000000000701',
        '90000000-0000-4000-8000-000000000701',
        '60000000-0000-4000-8000-000000000701',
        JSON.stringify({ inputTokens: 1200, outputTokens: 2100, billableUnits: 3300 }),
      ],
    )

    await database.query(
      `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
VALUES ($1, '40000000-0000-4000-8000-000000000701', -17, 9983, 'request_charge', $2, '2026-05-20T10:01:06.000Z')
`,
      ['70000000-0000-4000-8000-000000000701', '90000000-0000-4000-8000-000000000701'],
    )

    const repository = createBuyerSessionRepository(database as DatabaseClient)

    const sessions = await repository.listRecentBuyerSessions(buyerUserId)

    expect(sessions).toEqual([
      { id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'pro-account-7b21', tokens: 3300, costUsdCents: 17, durationSeconds: 65 },
      { id: '90000000-0000-4000-8000-000000000702', status: 'failed', account: 'pro-account-7b21', tokens: 0, costUsdCents: 0, durationSeconds: 4 },
    ])
    expect(Object.isFrozen(sessions)).toBe(true)
    expect(sessions.every((session) => Object.isFrozen(session))).toBe(true)
  })
})
