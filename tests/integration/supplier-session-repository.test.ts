import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierSessionRepository } from '@/modules/supplier-sessions/supplier-session-repository'

const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000921'
const OTHER_SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000922'
const BUYER_USER_ID = '20000000-0000-4000-8000-000000000921'
const OTHER_BUYER_USER_ID = '20000000-0000-4000-8000-000000000922'
const SUPPLIER_ACCOUNT_ID = '30000000-0000-4000-8000-000000000921'
const OTHER_SUPPLIER_ACCOUNT_ID = '30000000-0000-4000-8000-000000000922'
const SUPPLIER_WALLET_ID = '40000000-0000-4000-8000-000000000921'
const OTHER_SUPPLIER_WALLET_ID = '40000000-0000-4000-8000-000000000922'
const openedDatabases: PGlite[] = []

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  openedDatabases.push(database)
  await applyMigrations(database as DatabaseClient)
  return database
}

afterEach(async () => {
  await Promise.all(openedDatabases.splice(0).map(async (database) => database.close()))
})

async function seedUser(database: PGlite, input: Readonly<{ userId: string; roleId: string; displayName: string }>): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
    [input.userId, `${input.userId}@example.com`, input.displayName],
  )

  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, $2)
`,
    [input.userId, input.roleId],
  )
}

async function seedSupplierAccount(database: PGlite, input: Readonly<{ supplierUserId: string; accountId: string; sessionId: string; walletId: string }>): Promise<void> {
  await database.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, balance_usd_cents, status)
VALUES ($1, $2, 'supplier_payable', 'USD', 0, 'active')
`,
    [input.walletId, input.supplierUserId],
  )

  await database.query(
    `
INSERT INTO supplier_connector_sessions (id, supplier_user_id, provider, connector_type, connector_session_ref, authorization_url, status, expires_at, completed_at)
VALUES ($1, $2, 'openai', 'cliproxy_sidecar', $3, 'https://connector.example/session', 'completed', NOW() + INTERVAL '1 hour', NOW())
`,
    [input.sessionId, input.supplierUserId, `session-${input.accountId}`],
  )

  await database.query(
    `
INSERT INTO supplier_accounts (id, connector_session_id, supplier_user_id, provider, plan_tier, account_label, connector_type, auth_id, connector_account_ref, encrypted_credential_ref, status, health_state)
VALUES ($1, $2, $3, 'openai', 'pro', 'Supplier account', 'cliproxy_sidecar', $4, $4, NULL, 'active', 'healthy')
`,
    [input.accountId, input.sessionId, input.supplierUserId, `connector-${input.accountId}`],
  )
}

async function seedGatewayRequest(database: PGlite, input: Readonly<{
  requestId: string
  supplierUserId: string
  supplierAccountId: string
  buyerUserId: string
  status: 'completed' | 'started' | 'upstream_failed' | 'client_aborted'
  startedAt: string
  completedAt: string | null
  failedAt: string | null
}>): Promise<void> {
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
VALUES ($1, $2, $3, $4, 'pro', 'openai', 'gpt-5.5', $5, $6, $7, $8)
`,
    [input.requestId, input.supplierUserId, input.supplierAccountId, input.buyerUserId, input.status, input.startedAt, input.completedAt, input.failedAt],
  )
}

async function seedUsage(database: PGlite, input: Readonly<{ routeAttemptId: string; requestId: string; occurredAt: string; inputTokens: number; outputTokens: number }>): Promise<void> {
  await database.query(
    `
INSERT INTO route_attempts (id, gateway_request_id, connector_type, status, routed_at, completed_at)
VALUES ($1, $2, 'cliproxy_sidecar', 'completed', $3, $3)
`,
    [input.routeAttemptId, input.requestId, input.occurredAt],
  )

  await database.query(
    `
INSERT INTO usage_events (id, gateway_request_id, route_attempt_id, event_type, occurred_at, payload)
VALUES ($1, $2, $3, 'usage_received', $4, $5::jsonb)
`,
    [crypto.randomUUID(), input.requestId, input.routeAttemptId, input.occurredAt, JSON.stringify({ inputTokens: input.inputTokens, outputTokens: input.outputTokens })],
  )
}

async function seedSupplierPayout(database: PGlite, input: Readonly<{ walletId: string; requestId: string; amountUsdCents: number; createdAt: string }>): Promise<void> {
  await database.query(
    `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
VALUES ($1, $2, $3, $3, 'supplier_payout', $4, $5)
`,
    [crypto.randomUUID(), input.walletId, input.amountUsdCents, input.requestId, input.createdAt],
  )
}

describe('supplier session repository', () => {
  test('lists recent supplier sessions with buyer label tokens earnings and duration', async () => {
    const database = await createMigratedDatabase()

    await seedUser(database, { userId: SUPPLIER_USER_ID, roleId: '00000000-0000-0000-0000-000000000002', displayName: 'Supplier One' })
    await seedUser(database, { userId: OTHER_SUPPLIER_USER_ID, roleId: '00000000-0000-0000-0000-000000000002', displayName: 'Supplier Two' })
    await seedUser(database, { userId: BUYER_USER_ID, roleId: '00000000-0000-0000-0000-000000000001', displayName: 'Mira Sato' })
    await seedUser(database, { userId: OTHER_BUYER_USER_ID, roleId: '00000000-0000-0000-0000-000000000001', displayName: '' })
    await seedSupplierAccount(database, { supplierUserId: SUPPLIER_USER_ID, accountId: SUPPLIER_ACCOUNT_ID, sessionId: '50000000-0000-4000-8000-000000000921', walletId: SUPPLIER_WALLET_ID })
    await seedSupplierAccount(database, { supplierUserId: OTHER_SUPPLIER_USER_ID, accountId: OTHER_SUPPLIER_ACCOUNT_ID, sessionId: '50000000-0000-4000-8000-000000000922', walletId: OTHER_SUPPLIER_WALLET_ID })

    await seedGatewayRequest(database, {
      requestId: '90000000-0000-4000-8000-000000000921',
      supplierUserId: SUPPLIER_USER_ID,
      supplierAccountId: SUPPLIER_ACCOUNT_ID,
      buyerUserId: BUYER_USER_ID,
      status: 'completed',
      startedAt: '2026-05-20T10:00:00.000Z',
      completedAt: '2026-05-20T10:01:05.000Z',
      failedAt: null,
    })
    await seedGatewayRequest(database, {
      requestId: '90000000-0000-4000-8000-000000000922',
      supplierUserId: SUPPLIER_USER_ID,
      supplierAccountId: SUPPLIER_ACCOUNT_ID,
      buyerUserId: OTHER_BUYER_USER_ID,
      status: 'upstream_failed',
      startedAt: '2026-05-20T09:00:00.000Z',
      completedAt: null,
      failedAt: '2026-05-20T09:00:04.000Z',
    })
    await seedGatewayRequest(database, {
      requestId: '90000000-0000-4000-8000-000000000923',
      supplierUserId: OTHER_SUPPLIER_USER_ID,
      supplierAccountId: OTHER_SUPPLIER_ACCOUNT_ID,
      buyerUserId: BUYER_USER_ID,
      status: 'completed',
      startedAt: '2026-05-20T08:00:00.000Z',
      completedAt: '2026-05-20T08:00:10.000Z',
      failedAt: null,
    })

    await seedUsage(database, { routeAttemptId: '60000000-0000-4000-8000-000000000921', requestId: '90000000-0000-4000-8000-000000000921', occurredAt: '2026-05-20T10:01:04.000Z', inputTokens: 1200, outputTokens: 2100 })
    await seedSupplierPayout(database, { walletId: SUPPLIER_WALLET_ID, requestId: '90000000-0000-4000-8000-000000000921', amountUsdCents: 12, createdAt: '2026-05-20T10:01:06.000Z' })
    await seedSupplierPayout(database, { walletId: OTHER_SUPPLIER_WALLET_ID, requestId: '90000000-0000-4000-8000-000000000923', amountUsdCents: 99, createdAt: '2026-05-20T08:00:12.000Z' })

    const repository = createSupplierSessionRepository(database as DatabaseClient)

    const sessions = await repository.listRecentSupplierSessions(SUPPLIER_USER_ID)

    expect(sessions).toEqual([
      { id: '90000000-0000-4000-8000-000000000921', status: 'complete', buyer: 'Mira Sato', tokens: 3300, earnedUsdCents: 12, durationSeconds: 65 },
      { id: '90000000-0000-4000-8000-000000000922', status: 'failed', buyer: 'Unknown buyer', tokens: 0, earnedUsdCents: 0, durationSeconds: 4 },
    ])
    expect(Object.isFrozen(sessions)).toBe(true)
    expect(sessions.every((session) => Object.isFrozen(session))).toBe(true)
  })
})
