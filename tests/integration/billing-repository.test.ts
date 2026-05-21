import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { createBillingRepository } from '@/modules/billing/billing-repository'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

const BUYER_USER_ID = 'aa000000-0000-0000-0000-000000000001'
const SUPPLIER_USER_ID = 'aa000000-0000-0000-0000-000000000002'
const BUYER_WALLET_ID = 'bb000000-0000-0000-0000-000000000001'
const SUPPLIER_WALLET_ID = 'bb000000-0000-0000-0000-000000000002'
const GATEWAY_REQUEST_ID = 'cc000000-0000-0000-0000-000000000001'
const VALID_BUYER_KEY_HASH =
  'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltFFFFFFFFFFFFFFFFFFFFFF$hashffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function seedWallets(db: PGlite, buyerBalance: number): Promise<void> {
  await db.query(
    `INSERT INTO users (id, email, display_name, status) VALUES ($1, 'buyer@test.com', 'Buyer', 'active')`,
    [BUYER_USER_ID],
  )
  await db.query(
    `INSERT INTO users (id, email, display_name, status) VALUES ($1, 'supplier@test.com', 'Supplier', 'active')`,
    [SUPPLIER_USER_ID],
  )
  await db.query(
    `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
     VALUES ($1, $2, 'buyer_cash', 'USD', 'active', $3)`,
    [BUYER_WALLET_ID, BUYER_USER_ID, buyerBalance],
  )
  await db.query(
    `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
     VALUES ($1, $2, 'supplier_payable', 'USD', 'active', 0)`,
    [SUPPLIER_WALLET_ID, SUPPLIER_USER_ID],
  )
}

async function expectSupplierPayoutState(db: PGlite, balanceUsdCents: number, payoutCount: string, payoutState: string): Promise<void> {
  const supplierResult = await db.query<{ balance_usd_cents: number }>(
    `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
    [SUPPLIER_USER_ID],
  )
  const txResult = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'supplier_payout' AND gateway_request_id = $1`,
    [GATEWAY_REQUEST_ID],
  )
  const gatewayResult = await db.query<{ supplier_payout_state: string }>(
    `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
    [GATEWAY_REQUEST_ID],
  )

  expect(Number(supplierResult.rows[0]!.balance_usd_cents)).toBe(balanceUsdCents)
  expect(txResult.rows[0]!.count).toBe(payoutCount)
  expect(gatewayResult.rows[0]!.supplier_payout_state).toBe(payoutState)
}

async function seedGatewayRequestFixture(db: PGlite): Promise<void> {
  await db.query(
    `INSERT INTO user_roles (user_id, role_id) VALUES ($1, '00000000-0000-0000-0000-000000000002')`,
    [SUPPLIER_USER_ID],
  )
  await db.query(
    `INSERT INTO supplier_connector_sessions (id, supplier_user_id, provider, connector_type, connector_session_ref, authorization_url, status, expires_at)
     VALUES ('dd000000-0000-0000-0000-000000000001', $1, 'openai', 'mock', 'sess-1', 'https://localhost/auth', 'pending', '2099-01-01T00:00:00Z')`,
    [SUPPLIER_USER_ID],
  )
  await db.query(
    `INSERT INTO supplier_accounts (id, connector_session_id, supplier_user_id, provider, account_label, connector_type, auth_id, connector_account_ref, status, health_state)
     VALUES ('ee000000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000001', $1, 'openai', 'Test Account', 'cliproxy_sidecar', 'ref-1', 'ref-1', 'active', 'healthy')`,
    [SUPPLIER_USER_ID],
  )
  await db.query(
    `INSERT INTO gateway_requests (id, supplier_user_id, supplier_account_id, provider, model, status, started_at)
     VALUES ($1, $2, 'ee000000-0000-0000-0000-000000000001', 'openai', 'gpt-5.5', 'started', NOW())`,
    [GATEWAY_REQUEST_ID, SUPPLIER_USER_ID],
  )
}

describe('billing repository', () => {
  describe('getBuyerBalanceUsdCents', () => {
    test('returns balance for existing buyer wallet', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 5000)
      const repo = createBillingRepository(db as DatabaseClient)

      const balance = await repo.getBuyerBalanceUsdCents(BUYER_USER_ID)

      expect(balance).toBe(5000)
    })

    test('returns null when buyer has no wallet', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      const balance = await repo.getBuyerBalanceUsdCents('ff000000-0000-0000-0000-000000000001')

      expect(balance).toBeNull()
    })

    test('returns 0 for zero balance', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 0)
      const repo = createBillingRepository(db as DatabaseClient)

      const balance = await repo.getBuyerBalanceUsdCents(BUYER_USER_ID)

      expect(balance).toBe(0)
    })

    test('reads only the USD buyer wallet when another currency wallet exists', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 5000)
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
         VALUES ('bb000000-0000-0000-0000-000000000098', $1, 'buyer_cash', 'EUR', 'active', 9000)`,
        [BUYER_USER_ID],
      )
      const repo = createBillingRepository(db as DatabaseClient)

      const balance = await repo.getBuyerBalanceUsdCents(BUYER_USER_ID)

      expect(balance).toBe(5000)
    })
  })

  describe('listAdminWallets', () => {
    test('lists recent USD wallets for admin visibility without exposing emails', async () => {
      const db = await createMigratedDatabase()
      await db.query(
        `INSERT INTO users (id, email, display_name, status)
         VALUES
           ('aa000000-0000-0000-0000-000000000101', 'buyer-secret@test.com', 'Buyer Visible', 'active'),
           ('aa000000-0000-0000-0000-000000000102', 'supplier-secret@test.com', 'Supplier Visible', 'active')`,
      )
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents, updated_at)
         VALUES
           ('bb000000-0000-0000-0000-000000000101', 'aa000000-0000-0000-0000-000000000101', 'buyer_cash', 'USD', 'active', 12500, '2026-05-20T10:00:00.000Z'),
           ('bb000000-0000-0000-0000-000000000102', 'aa000000-0000-0000-0000-000000000102', 'supplier_payable', 'USD', 'active', 7800, '2026-05-20T11:00:00.000Z'),
           ('bb000000-0000-0000-0000-000000000103', 'aa000000-0000-0000-0000-000000000101', 'buyer_cash', 'EUR', 'active', 99999, '2026-05-20T12:00:00.000Z')`,
      )
      const repo = createBillingRepository(db as DatabaseClient)

      const wallets = await repo.listAdminWallets()

      expect(wallets).toEqual([
        expect.objectContaining({
          id: 'bb000000-0000-0000-0000-000000000102',
          userId: 'aa000000-0000-0000-0000-000000000102',
          userDisplayName: 'Supplier Visible',
          walletType: 'supplier_payable',
          currency: 'USD',
          status: 'active',
          balanceUsdCents: 7800,
        }),
        expect.objectContaining({
          id: 'bb000000-0000-0000-0000-000000000101',
          userId: 'aa000000-0000-0000-0000-000000000101',
          userDisplayName: 'Buyer Visible',
          walletType: 'buyer_cash',
          currency: 'USD',
          status: 'active',
          balanceUsdCents: 12500,
        }),
      ])
      expect(JSON.stringify(wallets)).not.toContain('secret@test.com')
      expect(Object.isFrozen(wallets)).toBe(true)
      expect(wallets.every((wallet) => Object.isFrozen(wallet))).toBe(true)
    })

    test('caps admin wallet visibility to the most recent 50 USD wallets', async () => {
      const db = await createMigratedDatabase()

      for (let index = 1; index <= 51; index += 1) {
        const suffix = index.toString().padStart(12, '0')
        await db.query(
          `INSERT INTO users (id, email, display_name, status)
           VALUES ($1, $2, $3, 'active')`,
          [`aa000000-0000-0000-0000-${suffix}`, `wallet-${index}@test.com`, `Wallet ${index}`],
        )
        await db.query(
          `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents, updated_at)
           VALUES ($1, $2, 'buyer_cash', 'USD', 'active', $3, $4)`,
          [
            `bb000000-0000-0000-0000-${suffix}`,
            `aa000000-0000-0000-0000-${suffix}`,
            index,
            `2026-05-20T00:00:${index.toString().padStart(2, '0')}.000Z`,
          ],
        )
      }
      const repo = createBillingRepository(db as DatabaseClient)

      const wallets = await repo.listAdminWallets()

      expect(wallets).toHaveLength(50)
      expect(wallets[0]!.id).toBe('bb000000-0000-0000-0000-000000000051')
      expect(wallets.at(-1)!.id).toBe('bb000000-0000-0000-0000-000000000002')
    })
  })

  describe('listAdminBuyerUsage', () => {
    test('aggregates buyer spend and request counts by API key without exposing secrets', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 10000)
      await db.query(
        `INSERT INTO user_roles (user_id, role_id) VALUES ($1, '00000000-0000-0000-0000-000000000001')`,
        [BUYER_USER_ID],
      )
      await seedGatewayRequestFixture(db)
      await db.query(
        `INSERT INTO buyer_api_keys (id, buyer_user_id, key_prefix, key_hash, status, name, selected_tier, last_used_at, created_at)
         VALUES ($1, $2, 'eak_adminu01', $3, 'active', 'Production app', 'pro', '2026-05-20T12:30:00.000Z', '2026-05-19T10:00:00.000Z')`,
        ['70000000-0000-0000-0000-000000000811', BUYER_USER_ID, VALID_BUYER_KEY_HASH],
      )
      await db.query(
        `UPDATE gateway_requests
         SET buyer_user_id = $1,
             buyer_api_key_id = $2,
             selected_tier = 'pro',
             status = 'completed',
             started_at = '2026-05-20T12:00:00.000Z',
             completed_at = '2026-05-20T12:00:01.000Z'
         WHERE id = $3`,
        [BUYER_USER_ID, '70000000-0000-0000-0000-000000000811', GATEWAY_REQUEST_ID],
      )
      await db.query(
        `INSERT INTO gateway_requests (id, supplier_user_id, supplier_account_id, provider, model, status, started_at, completed_at, buyer_user_id, buyer_api_key_id, selected_tier)
         VALUES ('cc000000-0000-0000-0000-000000000002', $1, 'ee000000-0000-0000-0000-000000000001', 'openai', 'gpt-5.5', 'completed', '2026-05-20T12:20:00.000Z', '2026-05-20T12:20:02.000Z', $2, $3, 'pro')`,
        [SUPPLIER_USER_ID, BUYER_USER_ID, '70000000-0000-0000-0000-000000000811'],
      )
      await db.query(
        `INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
         VALUES
           ('dd000000-0000-0000-0000-000000000811', $1, -17, 9983, 'request_charge', $2, '2026-05-20T12:00:02.000Z'),
           ('dd000000-0000-0000-0000-000000000812', $1, -25, 9958, 'request_charge', 'cc000000-0000-0000-0000-000000000002', '2026-05-20T12:20:03.000Z')`,
        [BUYER_WALLET_ID, GATEWAY_REQUEST_ID],
      )
      const repo = createBillingRepository(db as DatabaseClient)

      const usage = await repo.listAdminBuyerUsage()

      expect(usage).toEqual([
        expect.objectContaining({
          buyerUserId: BUYER_USER_ID,
          buyerDisplayName: 'Buyer',
          keyId: '70000000-0000-0000-0000-000000000811',
          keyPrefix: 'eak_adminu01',
          keyName: 'Production app',
          keyStatus: 'active',
          selectedTier: 'pro',
          requestCount: 2,
          spentUsdCents: 42,
          lastRequestAt: '2026-05-20T12:20:00.000Z',
          lastUsedAt: '2026-05-20T12:30:00.000Z',
        }),
      ])
      expect(JSON.stringify(usage)).not.toContain('buyer@test.com')
      expect(JSON.stringify(usage)).not.toContain('scrypt$v1')
      expect(Object.isFrozen(usage)).toBe(true)
      expect(usage.every((row) => Object.isFrozen(row))).toBe(true)
    })
  })

  describe('listBuyerTransactions', () => {
    test('lists buyer wallet transactions and seven-day spend summary', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 10000)
      await seedGatewayRequestFixture(db)
      await db.query(`UPDATE gateway_requests SET buyer_user_id = $1 WHERE id = $2`, [BUYER_USER_ID, GATEWAY_REQUEST_ID])
      await db.query(
        `INSERT INTO users (id, email, display_name, status) VALUES ('aa000000-0000-0000-0000-000000000099', 'other@test.com', 'Other', 'active')`,
      )
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
         VALUES
           ('bb000000-0000-0000-0000-000000000098', $1, 'buyer_cash', 'EUR', 'active', 7000),
           ('bb000000-0000-0000-0000-000000000099', 'aa000000-0000-0000-0000-000000000099', 'buyer_cash', 'USD', 'active', 5000)`,
        [BUYER_USER_ID],
      )
      await db.query(
        `INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id, created_at)
         VALUES
           ('dd000000-0000-0000-0000-000000000001', $1, -17, 9983, 'request_charge', $2, NOW() - INTERVAL '1 day'),
           ('dd000000-0000-0000-0000-000000000002', $1, 5000, 14983, 'admin_topup', NULL, NOW() - INTERVAL '2 days'),
           ('dd000000-0000-0000-0000-000000000003', $1, -91, 9892, 'request_charge', NULL, NOW() - INTERVAL '8 days'),
           ('dd000000-0000-0000-0000-000000000004', 'bb000000-0000-0000-0000-000000000099', -999, 4001, 'request_charge', NULL, NOW()),
           ('dd000000-0000-0000-0000-000000000005', 'bb000000-0000-0000-0000-000000000098', -777, 6223, 'request_charge', NULL, NOW())`,
        [BUYER_WALLET_ID, GATEWAY_REQUEST_ID],
      )
      const repo = createBillingRepository(db as DatabaseClient)

      const result = await repo.listBuyerTransactions(BUYER_USER_ID)

      expect(result.spentLast7dUsdCents).toBe(17)
      expect(result.transactions).toEqual([
        expect.objectContaining({ id: 'dd000000-0000-0000-0000-000000000001', amountUsdCents: -17, balanceAfterUsdCents: 9983, reason: 'request_charge', gatewayRequestId: GATEWAY_REQUEST_ID }),
        expect.objectContaining({ id: 'dd000000-0000-0000-0000-000000000002', amountUsdCents: 5000, balanceAfterUsdCents: 14983, reason: 'admin_topup', gatewayRequestId: null }),
        expect.objectContaining({ id: 'dd000000-0000-0000-0000-000000000003', amountUsdCents: -91, balanceAfterUsdCents: 9892, reason: 'request_charge', gatewayRequestId: null }),
      ])
      expect(result.transactions).toHaveLength(3)
      expect(result.transactions.every((transaction) => typeof transaction.createdAt === 'string')).toBe(true)
      expect(Object.isFrozen(result)).toBe(true)
      expect(Object.isFrozen(result.transactions)).toBe(true)
      expect(result.transactions.every((transaction) => Object.isFrozen(transaction))).toBe(true)
    })
  })

  describe('getTierPricing', () => {
    test('returns pricing for plus tier', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      const pricing = await repo.getTierPricing('plus')

      expect(pricing).not.toBeNull()
      expect(pricing?.tier).toBe('plus')
      expect(pricing?.inputUsdCentsPer1k).toBe(1)
      expect(pricing?.outputUsdCentsPer1k).toBe(3)
      expect(pricing?.supplierSharePct).toBe(70)
    })

    test('returns pricing for pro tier', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      const pricing = await repo.getTierPricing('pro')

      expect(pricing?.tier).toBe('pro')
      expect(pricing?.inputUsdCentsPer1k).toBe(2)
      expect(pricing?.outputUsdCentsPer1k).toBe(5)
    })

    test('returns pricing for max tier', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      const pricing = await repo.getTierPricing('max')

      expect(pricing?.tier).toBe('max')
      expect(pricing?.inputUsdCentsPer1k).toBe(3)
      expect(pricing?.outputUsdCentsPer1k).toBe(8)
    })

    test('returns null for unknown tier', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      const pricing = await repo.getTierPricing('unknown_tier')

      expect(pricing).toBeNull()
    })

    test('throws when tier pricing contains invalid numeric values', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)
      await db.query(`ALTER TABLE pool_tier_pricing ALTER COLUMN input_usd_cents_per_1k TYPE TEXT USING input_usd_cents_per_1k::text`)
      await db.query(`UPDATE pool_tier_pricing SET input_usd_cents_per_1k = 'not-a-number' WHERE tier = 'plus'`)

      await expect(repo.getTierPricing('plus')).rejects.toThrow('billing_repository_invalid_number')
    })

    test('throws when active model pricing contains invalid numeric values', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)
      await db.query(`ALTER TABLE model_catalog ALTER COLUMN input_ratio TYPE TEXT USING input_ratio::text`)
      await db.query(`UPDATE model_catalog SET input_ratio = 'not-a-number' WHERE model_name = 'gpt-5.5'`)

      await expect(repo.getModelPricing('gpt-5.5')).rejects.toThrow('billing_repository_invalid_positive_number')
    })
  })

  describe('chargeForRequest', () => {
    test('debits buyer wallet and leaves supplier payout pending', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
         VALUES ('bb000000-0000-0000-0000-000000000098', $1, 'buyer_cash', 'EUR', 'active', 9000)`,
        [BUYER_USER_ID],
      )
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 2000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const buyerResult = await db.query<{ currency: string; balance_usd_cents: number }>(
        `SELECT currency, balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash' ORDER BY currency`,
        [BUYER_USER_ID],
      )
      const supplierResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
        [SUPPLIER_USER_ID],
      )
      const gatewayResult = await db.query<{ supplier_payout_state: string }>(
        `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
        [GATEWAY_REQUEST_ID],
      )

      expect(buyerResult.rows.map((row) => Object.freeze({ currency: row.currency, balance: Number(row.balance_usd_cents) }))).toEqual([
        { currency: 'EUR', balance: 9000 },
        { currency: 'USD', balance: 993 },
      ])
      expect(Number(supplierResult.rows[0]!.balance_usd_cents)).toBe(0)
      expect(gatewayResult.rows[0]!.supplier_payout_state).toBe('pending')
    })

    test('inserts buyer wallet_transaction with request_charge reason only', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 500,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const txResult = await db.query<{ reason: string; amount_usd_cents: number; gateway_request_id: string }>(
        `SELECT reason, amount_usd_cents, gateway_request_id FROM wallet_transactions ORDER BY reason`,
      )

      expect(txResult.rows).toHaveLength(1)
      expect(txResult.rows[0]!.reason).toBe('request_charge')
      expect(Number(txResult.rows[0]!.amount_usd_cents)).toBeLessThan(0)
      expect(txResult.rows[0]!.gateway_request_id).toBe(GATEWAY_REQUEST_ID)
    })

    test('does not debit buyer when gateway request is missing', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          tier: 'plus',
          model: 'gpt-5.5',
          inputTokens: 1000,
          outputTokens: 2000,
          gatewayRequestId: GATEWAY_REQUEST_ID,
        }),
      ).rejects.toThrow('gateway_request_not_found')

      const buyerResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )
      const txResult = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'request_charge'`,
      )

      expect(Number(buyerResult.rows[0]!.balance_usd_cents)).toBe(1000)
      expect(txResult.rows[0]!.count).toBe('0')
    })

    test('does not double-debit buyer or reopen settled payout after request is charged', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)
      const chargeInput = Object.freeze({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 2000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      await repo.chargeForRequest(chargeInput)
      await db.query(`UPDATE gateway_requests SET supplier_payout_state = 'settled' WHERE id = $1`, [GATEWAY_REQUEST_ID])
      await repo.chargeForRequest(chargeInput)

      const buyerResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )
      const txResult = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'request_charge' AND gateway_request_id = $1`,
        [GATEWAY_REQUEST_ID],
      )
      const gatewayResult = await db.query<{ supplier_payout_state: string }>(
        `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
        [GATEWAY_REQUEST_ID],
      )

      expect(Number(buyerResult.rows[0]!.balance_usd_cents)).toBe(993)
      expect(txResult.rows[0]!.count).toBe('1')
      expect(gatewayResult.rows[0]!.supplier_payout_state).toBe('settled')
    })

    test('does not reopen terminal supplier payout state on first buyer charge', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      await db.query(`UPDATE gateway_requests SET supplier_payout_state = 'settled' WHERE id = $1`, [GATEWAY_REQUEST_ID])
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 2000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const gatewayResult = await db.query<{ supplier_payout_state: string }>(
        `SELECT supplier_payout_state FROM gateway_requests WHERE id = $1`,
        [GATEWAY_REQUEST_ID],
      )
      const chargeResult = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'request_charge' AND gateway_request_id = $1`,
        [GATEWAY_REQUEST_ID],
      )

      expect(gatewayResult.rows[0]!.supplier_payout_state).toBe('settled')
      expect(chargeResult.rows[0]!.count).toBe('1')
    })

    test('throws buyer_insufficient_balance when balance is zero', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 0)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          tier: 'plus',
          model: 'gpt-5.5',
          inputTokens: 100,
          outputTokens: 100,
          gatewayRequestId: GATEWAY_REQUEST_ID,
        }),
      ).rejects.toThrow('buyer_insufficient_balance')
    })

    test('throws buyer_insufficient_balance when balance is less than charge', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 3)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          tier: 'max',
          model: 'gpt-5.5',
          inputTokens: 10_000,
          outputTokens: 10_000,
          gatewayRequestId: GATEWAY_REQUEST_ID,
        }),
      ).rejects.toThrow('buyer_insufficient_balance')
    })

    test('throws tier_pricing_not_found when tier pricing is missing', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          tier: 'unknown_tier',
          model: 'gpt-5.5',
          inputTokens: 1000,
          outputTokens: 1000,
          gatewayRequestId: GATEWAY_REQUEST_ID,
        }),
      ).rejects.toThrow('tier_pricing_not_found')

      const buyerResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )

      expect(Number(buyerResult.rows[0]!.balance_usd_cents)).toBe(1000)
    })
  })

  describe('creditSupplierShareForUsage', () => {
    test('does not credit supplier payout until gateway request is completed and buyer charge exists', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)
      const payoutInput = Object.freeze({
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 10_000,
        outputTokens: 10_000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      await repo.creditSupplierShareForUsage(payoutInput)
      await expectSupplierPayoutState(db, 0, '0', 'pending')

      await db.query(`UPDATE gateway_requests SET status = 'completed', completed_at = NOW() WHERE id = $1`, [GATEWAY_REQUEST_ID])
      await repo.creditSupplierShareForUsage(payoutInput)
      await expectSupplierPayoutState(db, 0, '0', 'pending')

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })
      await repo.creditSupplierShareForUsage(payoutInput)

      await expectSupplierPayoutState(db, 28, '1', 'settled')
    })

    test('settles eligible zero-share payout without inserting a supplier payout transaction', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      await db.query(`UPDATE pool_tier_pricing SET supplier_share_pct = 0 WHERE tier = 'plus'`)
      await db.query(`UPDATE gateway_requests SET status = 'completed', completed_at = NOW() WHERE id = $1`, [GATEWAY_REQUEST_ID])
      const repo = createBillingRepository(db as DatabaseClient)
      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const result = await repo.creditSupplierShareForUsage({
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1,
        outputTokens: 1,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      expect(result).toBe('settled')
      await expectSupplierPayoutState(db, 0, '0', 'settled')
    })

    test('does not double-credit supplier payout after request is settled', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
         VALUES ('bb000000-0000-0000-0000-000000000098', $1, 'supplier_payable', 'EUR', 'active', 9000)`,
        [SUPPLIER_USER_ID],
      )
      await seedGatewayRequestFixture(db)
      await db.query(`UPDATE gateway_requests SET status = 'completed', completed_at = NOW() WHERE id = $1`, [GATEWAY_REQUEST_ID])
      const repo = createBillingRepository(db as DatabaseClient)
      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })
      const payoutInput = Object.freeze({
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 10_000,
        outputTokens: 10_000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      await repo.creditSupplierShareForUsage(payoutInput)
      await repo.creditSupplierShareForUsage(payoutInput)

      const supplierResult = await db.query<{ currency: string; balance_usd_cents: number }>(
        `SELECT currency, balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable' ORDER BY currency`,
        [SUPPLIER_USER_ID],
      )
      const txResult = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM wallet_transactions WHERE reason = 'supplier_payout' AND gateway_request_id = $1`,
        [GATEWAY_REQUEST_ID],
      )

      expect(supplierResult.rows.map((row) => Object.freeze({ currency: row.currency, balance: Number(row.balance_usd_cents) }))).toEqual([
        { currency: 'EUR', balance: 9000 },
        { currency: 'USD', balance: 28 },
      ])
      expect(txResult.rows[0]!.count).toBe('1')
    })
  })

  describe('adminTopUp', () => {
    test('credits buyer wallet and returns new balance', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 100)
      await db.query(
        `INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
         VALUES ('bb000000-0000-0000-0000-000000000098', $1, 'buyer_cash', 'EUR', 'active', 9000)`,
        [BUYER_USER_ID],
      )
      const repo = createBillingRepository(db as DatabaseClient)

      const newBalance = await repo.adminTopUp({ buyerUserId: BUYER_USER_ID, amountUsdCents: 5000 })

      expect(newBalance).toBe(5100)

      const walletResult = await db.query<{ currency: string; balance_usd_cents: number }>(
        `SELECT currency, balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash' ORDER BY currency`,
        [BUYER_USER_ID],
      )
      expect(walletResult.rows.map((row) => Object.freeze({ currency: row.currency, balance: Number(row.balance_usd_cents) }))).toEqual([
        { currency: 'EUR', balance: 9000 },
        { currency: 'USD', balance: 5100 },
      ])
    })

    test('inserts admin_topup wallet_transaction', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 0)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.adminTopUp({ buyerUserId: BUYER_USER_ID, amountUsdCents: 10000 })

      const txResult = await db.query<{ reason: string; amount_usd_cents: number }>(
        `SELECT reason, amount_usd_cents FROM wallet_transactions WHERE reason = 'admin_topup'`,
      )

      expect(txResult.rows).toHaveLength(1)
      expect(txResult.rows[0]!.reason).toBe('admin_topup')
      expect(Number(txResult.rows[0]!.amount_usd_cents)).toBe(10000)
    })

    test('throws buyer_wallet_not_found for unknown user', async () => {
      const db = await createMigratedDatabase()
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.adminTopUp({
          buyerUserId: 'ff000000-0000-0000-0000-000000000099',
          amountUsdCents: 1000,
        }),
      ).rejects.toThrow('buyer_wallet_not_found')
    })
  })
})
