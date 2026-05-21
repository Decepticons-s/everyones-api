import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import { createAdminOverviewRepository } from '@/modules/admin/admin-overview-repository'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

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

async function seedSupplierAccount(
  database: PGlite,
  input: Readonly<{
    userId: string
    sessionId: string
    accountId: string
    label: string
    status: string
    healthState: string
  }>,
): Promise<void> {
  await database.query(
    `INSERT INTO users (id, email, display_name, status)
     VALUES ($1, $2, $3, 'active')`,
    [input.userId, `${input.userId}@secret.test`, input.label],
  )

  await database.query(
    `INSERT INTO user_roles (user_id, role_id)
     VALUES ($1, '00000000-0000-0000-0000-000000000002')`,
    [input.userId],
  )

  await database.query(
    `INSERT INTO supplier_connector_sessions (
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
     VALUES ($1, $2, 'openai', 'mock', $3, 'http://localhost/connect', 'completed', '2099-01-01T00:00:00.000Z', NOW())`,
    [input.sessionId, input.userId, `session-${input.accountId}`],
  )

  await database.query(
    `INSERT INTO supplier_accounts (
       id,
       connector_session_id,
       supplier_user_id,
       provider,
       account_label,
       connector_type,
       auth_id,
       connector_account_ref,
       encrypted_credential_ref,
       status,
       health_state
     )
     VALUES ($1, $2, $3, 'openai', $4, 'cliproxy_sidecar', $5, $5, 'kms://secret-ref', $6, $7)`,
    [input.accountId, input.sessionId, input.userId, input.label, `cliproxy-${input.accountId}`, input.status, input.healthState],
  )
}

async function seedGatewayRequest(
  database: PGlite,
  input: Readonly<{
    id: string
    supplierUserId: string
    supplierAccountId: string
    startedAtExpression: string
  }>,
): Promise<void> {
  await database.query(
    `INSERT INTO gateway_requests (
       id,
       supplier_user_id,
       supplier_account_id,
       provider,
       model,
       status,
       started_at
     )
     VALUES ($1, $2, $3, 'openai', 'gpt-5.5', 'started', ${input.startedAtExpression})`,
    [input.id, input.supplierUserId, input.supplierAccountId],
  )
}

describe('admin overview repository', () => {
  test('returns safe aggregate overview counts and balances', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database, {
      userId: '10000000-0000-4000-8000-000000000951',
      sessionId: '40000000-0000-4000-8000-000000000951',
      accountId: '20000000-0000-4000-8000-000000000951',
      label: 'Healthy Supplier',
      status: 'active',
      healthState: 'healthy',
    })
    await seedSupplierAccount(database, {
      userId: '10000000-0000-4000-8000-000000000952',
      sessionId: '40000000-0000-4000-8000-000000000952',
      accountId: '20000000-0000-4000-8000-000000000952',
      label: 'Degraded Supplier',
      status: 'active',
      healthState: 'degraded',
    })
    await seedSupplierAccount(database, {
      userId: '10000000-0000-4000-8000-000000000953',
      sessionId: '40000000-0000-4000-8000-000000000953',
      accountId: '20000000-0000-4000-8000-000000000953',
      label: 'Cooldown Supplier',
      status: 'cooldown',
      healthState: 'healthy',
    })
    await database.query(
      `INSERT INTO users (id, email, display_name, status)
       VALUES
         ('10000000-0000-4000-8000-000000000961', 'buyer-secret@test.com', 'Buyer Secret', 'active'),
         ('10000000-0000-4000-8000-000000000962', 'frozen-buyer-secret@test.com', 'Frozen Buyer Secret', 'active')`,
    )
    await database.query(
      `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
       VALUES
         ('80000000-0000-4000-8000-000000000951', '10000000-0000-4000-8000-000000000961', 'buyer_cash', 'USD', 'active', 12500),
         ('80000000-0000-4000-8000-000000000952', '10000000-0000-4000-8000-000000000951', 'supplier_payable', 'USD', 'active', 7800),
         ('80000000-0000-4000-8000-000000000953', '10000000-0000-4000-8000-000000000962', 'buyer_cash', 'USD', 'frozen', 999999),
         ('80000000-0000-4000-8000-000000000954', '10000000-0000-4000-8000-000000000952', 'supplier_payable', 'EUR', 'active', 999999)`,
    )
    await seedGatewayRequest(database, {
      id: '50000000-0000-4000-8000-000000000951',
      supplierUserId: '10000000-0000-4000-8000-000000000951',
      supplierAccountId: '20000000-0000-4000-8000-000000000951',
      startedAtExpression: "NOW() - INTERVAL '1 hour'",
    })
    await seedGatewayRequest(database, {
      id: '50000000-0000-4000-8000-000000000952',
      supplierUserId: '10000000-0000-4000-8000-000000000952',
      supplierAccountId: '20000000-0000-4000-8000-000000000952',
      startedAtExpression: "NOW() - INTERVAL '25 hours'",
    })
    await database.query(
      `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, metadata, created_at)
       VALUES
         ('90000000-0000-4000-8000-000000000951', '10000000-0000-4000-8000-000000000961', 'admin_manual_health_refresh', 'supplier_account', '20000000-0000-4000-8000-000000000951', '{"credential":"kms://secret-ref","email":"buyer-secret@test.com"}'::jsonb, NOW() - INTERVAL '2 hours'),
         ('90000000-0000-4000-8000-000000000952', NULL, 'admin_manual_completion_reconcile', 'connector_session', '40000000-0000-4000-8000-000000000951', '{}'::jsonb, NOW() - INTERVAL '26 hours')`,
    )
    const repository = createAdminOverviewRepository(database as DatabaseClient)

    const summary = await repository.getAdminOverviewSummary()

    expect(summary).toEqual(Object.freeze({
      activeSupplierAccounts: 2,
      healthySupplierAccounts: 1,
      degradedSupplierAccounts: 1,
      buyerWalletBalanceUsdCents: 12500,
      supplierPayableBalanceUsdCents: 7800,
      gatewayRequestsLast24h: 1,
      auditLogsLast24h: 1,
    }))
    expect(JSON.stringify(summary)).not.toContain('buyer-secret@test.com')
    expect(JSON.stringify(summary)).not.toContain('kms://')
    expect(JSON.stringify(summary)).not.toContain('metadata')
    expect(Object.isFrozen(summary)).toBe(true)
  })

  test('returns zero aggregates when there is no admin overview data', async () => {
    const database = await createMigratedDatabase()
    const repository = createAdminOverviewRepository(database as DatabaseClient)

    const summary = await repository.getAdminOverviewSummary()

    expect(summary).toEqual(Object.freeze({
      activeSupplierAccounts: 0,
      healthySupplierAccounts: 0,
      degradedSupplierAccounts: 0,
      buyerWalletBalanceUsdCents: 0,
      supplierPayableBalanceUsdCents: 0,
      gatewayRequestsLast24h: 0,
      auditLogsLast24h: 0,
    }))
  })

  test('rejects malformed aggregate numbers instead of truncating them', async () => {
    const client: DatabaseClient = Object.freeze({
      query: async <Row,>() => Object.freeze({
        rows: [Object.freeze({
          active_supplier_accounts: '1row',
          healthy_supplier_accounts: '0',
          degraded_supplier_accounts: '0',
          buyer_wallet_balance_usd_cents: '0',
          supplier_payable_balance_usd_cents: '0',
          gateway_requests_last_24h: '0',
          audit_logs_last_24h: '0',
        }) as Row],
      }),
    })
    const repository = createAdminOverviewRepository(client)

    await expect(repository.getAdminOverviewSummary()).rejects.toThrow('admin_overview_repository_invalid_number')
  })
})
