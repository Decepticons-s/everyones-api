import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000811'
const OTHER_SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000812'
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

async function seedSupplier(database: PGlite, input: Readonly<{ userId: string; sessionId: string; activeAccountId: string; walletId: string }>): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, 'Supplier User', 'active')
`,
    [input.userId, `${input.userId}@example.com`],
  )

  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, '00000000-0000-0000-0000-000000000002')
`,
    [input.userId],
  )

  await database.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ($1, $2, 'supplier_payable', 'USD', 'active', 2468)
`,
    [input.walletId, input.userId],
  )

  await database.query(
    `
INSERT INTO supplier_connector_sessions (id, supplier_user_id, provider, connector_type, connector_session_ref, authorization_url, status, expires_at, completed_at)
VALUES ($1, $2, 'openai', 'mock', $3, 'http://localhost/connect', 'completed', '2099-01-01T00:00:00.000Z', NOW())
`,
    [input.sessionId, input.userId, `session-${input.userId}`],
  )

  await database.query(
    `
INSERT INTO supplier_accounts (id, connector_session_id, supplier_user_id, provider, plan_tier, account_label, connector_type, auth_id, connector_account_ref, encrypted_credential_ref, status, health_state)
VALUES ($1, $2, $3, 'openai', 'plus', 'Active account', 'cliproxy_sidecar', $4, $4, 'kms://active', 'active', 'healthy')
`,
    [input.activeAccountId, input.sessionId, input.userId, `active-${input.userId}`],
  )
}

async function seedCompletedRequestWithPayout(database: PGlite, input: Readonly<{ requestId: string; supplierUserId: string; supplierAccountId: string; walletId: string; payoutUsdCents: number; createdAt: string }>): Promise<void> {
  await database.query(
    `
INSERT INTO gateway_requests (id, supplier_user_id, supplier_account_id, provider, model, status, started_at, completed_at, created_at)
VALUES ($1, $2, $3, 'openai', 'gpt-5.5', 'completed', $4, $4, $4)
`,
    [input.requestId, input.supplierUserId, input.supplierAccountId, input.createdAt],
  )

  await database.query(
    `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
VALUES ($1, $2, $3, $4, 'supplier_payout', $5, $6)
`,
    [crypto.randomUUID(), input.walletId, input.payoutUsdCents, input.payoutUsdCents, input.requestId, input.createdAt],
  )
}

describe('supplier repository dashboard summary', () => {
  test('returns supplier payable balance, recent earnings, fees, sessions, and active accounts', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplier(database, {
      userId: SUPPLIER_USER_ID,
      sessionId: '40000000-0000-4000-8000-000000000811',
      activeAccountId: '20000000-0000-4000-8000-000000000811',
      walletId: '80000000-0000-4000-8000-000000000811',
    })
    await seedSupplier(database, {
      userId: OTHER_SUPPLIER_USER_ID,
      sessionId: '40000000-0000-4000-8000-000000000812',
      activeAccountId: '20000000-0000-4000-8000-000000000813',
      walletId: '80000000-0000-4000-8000-000000000812',
    })

    await seedCompletedRequestWithPayout(database, {
      requestId: '50000000-0000-4000-8000-000000000811',
      supplierUserId: SUPPLIER_USER_ID,
      supplierAccountId: '20000000-0000-4000-8000-000000000811',
      walletId: '80000000-0000-4000-8000-000000000811',
      payoutUsdCents: 700,
      createdAt: '2099-01-02T00:00:00.000Z',
    })
    await seedCompletedRequestWithPayout(database, {
      requestId: '50000000-0000-4000-8000-000000000812',
      supplierUserId: SUPPLIER_USER_ID,
      supplierAccountId: '20000000-0000-4000-8000-000000000811',
      walletId: '80000000-0000-4000-8000-000000000811',
      payoutUsdCents: 1400,
      createdAt: '2099-01-03T00:00:00.000Z',
    })
    await seedCompletedRequestWithPayout(database, {
      requestId: '50000000-0000-4000-8000-000000000813',
      supplierUserId: SUPPLIER_USER_ID,
      supplierAccountId: '20000000-0000-4000-8000-000000000811',
      walletId: '80000000-0000-4000-8000-000000000811',
      payoutUsdCents: 300,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    await seedCompletedRequestWithPayout(database, {
      requestId: '50000000-0000-4000-8000-000000000814',
      supplierUserId: OTHER_SUPPLIER_USER_ID,
      supplierAccountId: '20000000-0000-4000-8000-000000000813',
      walletId: '80000000-0000-4000-8000-000000000812',
      payoutUsdCents: 999,
      createdAt: '2099-01-02T00:00:00.000Z',
    })
    await database.query(
      `
INSERT INTO gateway_requests (id, supplier_user_id, supplier_account_id, provider, model, status, started_at, completed_at, created_at)
VALUES ($1, $2, $3, 'openai', 'gpt-5.5', 'completed', $4, $4, $4)
`,
      [
        '50000000-0000-4000-8000-000000000815',
        OTHER_SUPPLIER_USER_ID,
        '20000000-0000-4000-8000-000000000813',
        '2099-01-04T00:00:00.000Z',
      ],
    )
    await database.query(
      `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
VALUES ($1, $2, 500, 500, 'supplier_payout', $3, '2099-01-04T00:00:00.000Z')
`,
      [crypto.randomUUID(), '80000000-0000-4000-8000-000000000811', '50000000-0000-4000-8000-000000000815'],
    )

    const summary = await repository.getSupplierDashboardSummary(SUPPLIER_USER_ID, '2099-01-09T00:00:00.000Z')

    expect(summary).toEqual({
      payableBalanceUsdCents: 2468,
      earnedLast7dUsdCents: 2100,
      platformFeeLast7dUsdCents: 900,
      hostedSessionsLast7d: 2,
      activeAccountCount: 1,
    })
    expect(Object.isFrozen(summary)).toBe(true)
  })

  test('returns zeroed summary when supplier has no wallet or activity', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, 'empty-supplier@example.com', 'Empty Supplier', 'active')
`,
      [SUPPLIER_USER_ID],
    )
    await database.query(
      `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, '00000000-0000-0000-0000-000000000002')
`,
      [SUPPLIER_USER_ID],
    )

    await expect(repository.getSupplierDashboardSummary(SUPPLIER_USER_ID, '2099-01-09T00:00:00.000Z')).resolves.toEqual({
      payableBalanceUsdCents: 0,
      earnedLast7dUsdCents: 0,
      platformFeeLast7dUsdCents: 0,
      hostedSessionsLast7d: 0,
      activeAccountCount: 0,
    })
  })
})
