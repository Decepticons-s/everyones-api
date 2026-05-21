import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test, vi } from 'vitest'

import { createBillingRepository } from '@/modules/billing/billing-repository'
import { drainCLIProxyUsageQueue, parseCLIProxyUsageRecord, settleSupplierPayoutsFromUsageRecords, type CLIProxyUsageRecord } from '@/modules/billing/usage-queue-consumer'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

const SUPPLIER_A_USER_ID = 'aa100000-0000-0000-0000-000000000002'
const SUPPLIER_B_USER_ID = 'aa100000-0000-0000-0000-000000000003'
const GATEWAY_REQUEST_ID = 'cc100000-0000-0000-0000-000000000001'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function seedAttributionFixture(db: PGlite): Promise<void> {
  await db.query(`
INSERT INTO users (id, email, display_name, status)
VALUES
  ('aa100000-0000-0000-0000-000000000001', 'buyer-a2@test.com', 'Buyer A2', 'active'),
  ('aa100000-0000-0000-0000-000000000002', 'supplier-a@test.com', 'Supplier A', 'active'),
  ('aa100000-0000-0000-0000-000000000003', 'supplier-b@test.com', 'Supplier B', 'active')
`)
  await db.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES
  ('aa100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002'),
  ('aa100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002')
`)
  await db.query(`
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES
  ('bb100000-0000-0000-0000-000000000001', 'aa100000-0000-0000-0000-000000000001', 'buyer_cash', 'USD', 'active', 1000),
  ('bb100000-0000-0000-0000-000000000002', 'aa100000-0000-0000-0000-000000000002', 'supplier_payable', 'USD', 'active', 0),
  ('bb100000-0000-0000-0000-000000000003', 'aa100000-0000-0000-0000-000000000003', 'supplier_payable', 'USD', 'active', 0)
`)
  await db.query(`
INSERT INTO supplier_connector_sessions (id, supplier_user_id, provider, connector_type, connector_session_ref, authorization_url, status, expires_at)
VALUES
  ('dd100000-0000-0000-0000-000000000002', 'aa100000-0000-0000-0000-000000000002', 'openai', 'mock', 'sess-a', 'https://localhost/auth-a', 'pending', '2099-01-01T00:00:00Z'),
  ('dd100000-0000-0000-0000-000000000003', 'aa100000-0000-0000-0000-000000000003', 'openai', 'mock', 'sess-b', 'https://localhost/auth-b', 'pending', '2099-01-01T00:00:00Z')
`)
  await db.query(`
INSERT INTO supplier_accounts (id, connector_session_id, supplier_user_id, provider, plan_tier, account_label, connector_type, auth_id, connector_account_ref, status, health_state)
VALUES
  ('ee100000-0000-0000-0000-000000000002', 'dd100000-0000-0000-0000-000000000002', 'aa100000-0000-0000-0000-000000000002', 'openai', 'plus', 'Preselected Account A', 'cliproxy_sidecar', 'auth-file-a.json', 'auth-file-a.json', 'active', 'healthy'),
  ('ee100000-0000-0000-0000-000000000003', 'dd100000-0000-0000-0000-000000000003', 'aa100000-0000-0000-0000-000000000003', 'openai', 'plus', 'Actual Account B', 'cliproxy_sidecar', 'auth-file-b.json', 'auth-file-b.json', 'active', 'healthy')
`)
  await db.query(`
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  buyer_user_id,
  provider,
  model,
  status,
  started_at,
  completed_at,
  upstream_request_id,
  supplier_payout_state,
  selected_tier
)
VALUES (
  'cc100000-0000-0000-0000-000000000001',
  'aa100000-0000-0000-0000-000000000002',
  'ee100000-0000-0000-0000-000000000002',
  'aa100000-0000-0000-0000-000000000001',
  'openai',
  'gpt-5.5',
  'completed',
  '2026-05-19T00:00:00.000Z',
  '2026-05-19T00:00:01.000Z',
  'upstream-a2-1',
  'pending',
  'plus'
)
`)
  await db.query(`
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ('ff100000-0000-0000-0000-000000000001', 'bb100000-0000-0000-0000-000000000001', -40, 960, 'request_charge', 'cc100000-0000-0000-0000-000000000001')
`)
}

function usageRecord(overrides: Partial<CLIProxyUsageRecord> = Object.freeze({})): CLIProxyUsageRecord {
  return Object.freeze({
    requestId: 'upstream-a2-1',
    authIndex: 'auth-file-b.json',
    provider: 'openai',
    model: 'gpt-5.5',
    inputTokens: 10_000,
    outputTokens: 10_000,
    failed: false,
    ...overrides,
  })
}

describe('usage queue consumer', () => {
  test('credits the supplier account resolved from usage auth_index instead of the preselected route account', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord()],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'settled' }])

    const walletRows = await db.query<{ user_id: string; balance_usd_cents: number }>(`
SELECT user_id, balance_usd_cents
FROM wallets
WHERE wallet_type = 'supplier_payable'
ORDER BY user_id
`)
    expect(walletRows.rows.map((row) => ({ userId: row.user_id, balance: Number(row.balance_usd_cents) }))).toEqual([
      { userId: SUPPLIER_A_USER_ID, balance: 0 },
      { userId: SUPPLIER_B_USER_ID, balance: 28 },
    ])

    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )
    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'settled' }])
  })

  test('is idempotent when the same usage record is consumed more than once', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    await settleSupplierPayoutsFromUsageRecords({ usageRecords: [usageRecord()], billingRepository, supplierRepository })
    await settleSupplierPayoutsFromUsageRecords({ usageRecords: [usageRecord()], billingRepository, supplierRepository })

    const walletRows = await db.query<{ balance_usd_cents: number }>(
      `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
      [SUPPLIER_B_USER_ID],
    )
    const payoutRows = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'supplier_payout' AND gateway_request_id = $1`,
      [GATEWAY_REQUEST_ID],
    )

    expect(Number(walletRows.rows[0]!.balance_usd_cents)).toBe(28)
    expect(payoutRows.rows[0]!.count).toBe('1')
  })

  test('reports not_eligible when billing repository refuses to credit payout', async () => {
    const creditSupplierShareForUsage = vi.fn(async () => 'not_eligible' as const)
    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord()],
      billingRepository: Object.freeze({ creditSupplierShareForUsage }),
      supplierRepository: Object.freeze({
        findGatewayRequestBillingAttributionByUpstreamRequestId: vi.fn(async () =>
          Object.freeze({
            id: GATEWAY_REQUEST_ID,
            provider: 'openai' as const,
            selectedTier: 'plus',
            model: 'gpt-5.5',
            supplierPayoutState: 'pending' as const,
          }),
        ),
        findSupplierAccountByConnectorAccountRef: vi.fn(async () =>
          Object.freeze({
            supplierUserId: SUPPLIER_B_USER_ID,
            supplierAccountId: 'ee100000-0000-0000-0000-000000000003',
            provider: 'openai' as const,
            planTier: 'plus',
          }),
        ),
        markGatewayRequestSupplierPayoutUnmatched: vi.fn(async () => undefined),
      }),
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'not_eligible' }])
    expect(creditSupplierShareForUsage).toHaveBeenCalledTimes(1)
  })

  test('does not credit supplier or close payout when usage provider does not match gateway request provider', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord({ provider: 'anthropic' })],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'invalid' }])

    const walletRows = await db.query<{ user_id: string; balance_usd_cents: number }>(`
SELECT user_id, balance_usd_cents
FROM wallets
WHERE wallet_type = 'supplier_payable'
ORDER BY user_id
`)
    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )

    expect(walletRows.rows.map((row) => ({ userId: row.user_id, balance: Number(row.balance_usd_cents) }))).toEqual([
      { userId: SUPPLIER_A_USER_ID, balance: 0 },
      { userId: SUPPLIER_B_USER_ID, balance: 0 },
    ])
    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'pending' }])
  })

  test('does not credit supplier or close payout when usage model does not match gateway request model', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord({ model: 'gpt-other' })],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'invalid' }])

    const walletRows = await db.query<{ balance_usd_cents: number }>(
      `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
      [SUPPLIER_B_USER_ID],
    )
    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )

    expect(Number(walletRows.rows[0]!.balance_usd_cents)).toBe(0)
    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'pending' }])
  })

  test('does not credit supplier when usage auth_index tier does not match selected tier', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    await db.query(`UPDATE supplier_accounts SET plan_tier = 'pro' WHERE connector_account_ref = 'auth-file-b.json'`)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord()],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'unmatched' }])

    const walletRows = await db.query<{ balance_usd_cents: number }>(
      `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
      [SUPPLIER_B_USER_ID],
    )
    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )

    expect(Number(walletRows.rows[0]!.balance_usd_cents)).toBe(0)
    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'unmatched' }])
  })

  test('drains CLIProxy usage queue into processing list and retries existing processing items with a single atomic Redis eval', async () => {
    const evalMock: (script: string, keyCount: 2, queueKey: string, processingKey: string) => Promise<readonly string[]> = vi.fn(async () => [
      JSON.stringify({ request_id: 'upstream-retry', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: 3, output_tokens: 4 }),
      JSON.stringify({ request_id: 'upstream-a2-1', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: 1, output_tokens: 2 }),
      'not-json',
    ])
    const lremMock = vi.fn(async () => undefined)
    const redis = Object.freeze({
      connect: vi.fn(async () => undefined),
      eval: evalMock,
      lrem: lremMock,
      disconnect: vi.fn(() => undefined),
    })

    const batch = await drainCLIProxyUsageQueue('redis://test', 'usage-queue', () => redis)

    expect(batch.records).toEqual([
      {
        raw: JSON.stringify({ request_id: 'upstream-retry', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: 3, output_tokens: 4 }),
        record: {
          requestId: 'upstream-retry',
          authIndex: 'auth-file-b.json',
          provider: 'openai',
          model: 'gpt-5.5',
          inputTokens: 3,
          outputTokens: 4,
          failed: false,
        },
      },
      {
        raw: JSON.stringify({ request_id: 'upstream-a2-1', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: 1, output_tokens: 2 }),
        record: {
          requestId: 'upstream-a2-1',
          authIndex: 'auth-file-b.json',
          provider: 'openai',
          model: 'gpt-5.5',
          inputTokens: 1,
          outputTokens: 2,
          failed: false,
        },
      },
    ])
    expect(batch.invalidRawItems).toEqual(['not-json'])
    expect(batch.ack).toEqual(expect.any(Function))
    expect(batch.close).toEqual(expect.any(Function))
    expect(evalMock).toHaveBeenCalledTimes(1)
    expect(evalMock).toHaveBeenCalledWith(expect.stringContaining("redis.call('LRANGE', KEYS[2], 0, -1)"), 2, 'usage-queue', 'usage-queue:processing')
  })

  test('parses usage records with non-boolean failed flag as invalid', () => {
    const parsed = parseCLIProxyUsageRecord(
      JSON.stringify({ request_id: 'upstream-a2-1', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: 1, output_tokens: 2, failed: 'true' }),
    )

    expect(parsed).toBeNull()
  })

  test('parses usage records with missing token fields as invalid', () => {
    const parsed = parseCLIProxyUsageRecord(JSON.stringify({ request_id: 'upstream-a2-1', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5' }))

    expect(parsed).toBeNull()
  })

  test('parses usage records with partial numeric token strings as invalid', () => {
    const parsed = parseCLIProxyUsageRecord(
      JSON.stringify({ request_id: 'upstream-a2-1', auth_index: 'auth-file-b.json', provider: 'openai', model: 'gpt-5.5', input_tokens: '1token', output_tokens: '2' }),
    )

    expect(parsed).toBeNull()
  })

  test('marks pending request unmatched when usage account cannot be mapped', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [usageRecord({ authIndex: 'missing-auth-file.json' })],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([{ requestId: 'upstream-a2-1', status: 'unmatched' }])

    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )
    const payoutRows = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'supplier_payout' AND gateway_request_id = $1`,
      [GATEWAY_REQUEST_ID],
    )

    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'unmatched' }])
    expect(payoutRows.rows[0]!.count).toBe('0')
  })

  test('ignores failed or malformed usage records without changing payout state', async () => {
    const db = await createMigratedDatabase()
    await seedAttributionFixture(db)
    const billingRepository = createBillingRepository(db as DatabaseClient)
    const supplierRepository = createSupplierRepository(db as DatabaseClient)

    const results = await settleSupplierPayoutsFromUsageRecords({
      usageRecords: [
        usageRecord({ failed: true }),
        usageRecord({ requestId: '   ' }),
        usageRecord({ provider: '' }),
        usageRecord({ model: '' }),
        usageRecord({ inputTokens: 1_000_000_001 }),
      ],
      billingRepository,
      supplierRepository,
    })

    expect(results).toEqual([
      { requestId: 'upstream-a2-1', status: 'skipped_failed' },
      { requestId: '', status: 'invalid' },
      { requestId: 'upstream-a2-1', status: 'invalid' },
      { requestId: 'upstream-a2-1', status: 'invalid' },
      { requestId: 'upstream-a2-1', status: 'invalid' },
    ])

    const gatewayRows = await db.query<{ supplier_payout_state: string }>(
      `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
      [GATEWAY_REQUEST_ID],
    )
    expect(gatewayRows.rows).toEqual([{ supplier_payout_state: 'pending' }])
  })
})
