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
    `INSERT INTO supplier_accounts (id, connector_session_id, supplier_user_id, provider, account_label, connector_type, connector_account_ref, status, health_state)
     VALUES ('ee000000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000001', $1, 'openai', 'Test Account', 'cliproxy_sidecar', 'ref-1', 'active', 'healthy')`,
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
  })

  describe('chargeForRequest', () => {
    test('debits buyer wallet and credits supplier wallet', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 2000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const buyerResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )
      const supplierResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'supplier_payable'`,
        [SUPPLIER_USER_ID],
      )

      // charge: ceil((1000*1 + 2000*3)/1000) = ceil(7) = 7 cents
      expect(Number(buyerResult.rows[0]!.balance_usd_cents)).toBe(993)
      // supplier share: floor(7 * 70/100) = floor(4.9) = 4 cents
      expect(Number(supplierResult.rows[0]!.balance_usd_cents)).toBe(4)
    })

    test('inserts buyer wallet_transaction with request_charge reason', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 500,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const txResult = await db.query<{ reason: string; amount_usd_cents: number; gateway_request_id: string }>(
        `SELECT reason, amount_usd_cents, gateway_request_id FROM wallet_transactions WHERE reason = 'request_charge'`,
      )

      expect(txResult.rows).toHaveLength(1)
      expect(txResult.rows[0]!.reason).toBe('request_charge')
      expect(Number(txResult.rows[0]!.amount_usd_cents)).toBeLessThan(0)
      expect(txResult.rows[0]!.gateway_request_id).toBe(GATEWAY_REQUEST_ID)
    })

    test('inserts supplier wallet_transaction with supplier_payout reason', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'plus',
        model: 'gpt-5.5',
        inputTokens: 10_000,
        outputTokens: 10_000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const txResult = await db.query<{ reason: string; amount_usd_cents: number }>(
        `SELECT reason, amount_usd_cents FROM wallet_transactions WHERE reason = 'supplier_payout'`,
      )

      expect(txResult.rows).toHaveLength(1)
      expect(Number(txResult.rows[0]!.amount_usd_cents)).toBeGreaterThan(0)
    })

    test('throws buyer_insufficient_balance when balance is zero', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 0)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          supplierUserId: SUPPLIER_USER_ID,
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
      // Balance = 3 cents, charge for large request > 3 cents
      await seedWallets(db, 3)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await expect(
        repo.chargeForRequest({
          buyerUserId: BUYER_USER_ID,
          supplierUserId: SUPPLIER_USER_ID,
          tier: 'max',
          model: 'gpt-5.5',
          inputTokens: 10_000,
          outputTokens: 10_000,
          gatewayRequestId: GATEWAY_REQUEST_ID,
        }),
      ).rejects.toThrow('buyer_insufficient_balance')
    })

    test('skips charge when tier pricing not found', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 1000)
      await seedGatewayRequestFixture(db)
      const repo = createBillingRepository(db as DatabaseClient)

      await repo.chargeForRequest({
        buyerUserId: BUYER_USER_ID,
        supplierUserId: SUPPLIER_USER_ID,
        tier: 'unknown_tier',
        model: 'gpt-5.5',
        inputTokens: 1000,
        outputTokens: 1000,
        gatewayRequestId: GATEWAY_REQUEST_ID,
      })

      const buyerResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )

      expect(Number(buyerResult.rows[0]!.balance_usd_cents)).toBe(1000)
    })
  })

  describe('adminTopUp', () => {
    test('credits buyer wallet and returns new balance', async () => {
      const db = await createMigratedDatabase()
      await seedWallets(db, 100)
      const repo = createBillingRepository(db as DatabaseClient)

      const newBalance = await repo.adminTopUp({ buyerUserId: BUYER_USER_ID, amountUsdCents: 5000 })

      expect(newBalance).toBe(5100)

      const walletResult = await db.query<{ balance_usd_cents: number }>(
        `SELECT balance_usd_cents FROM wallets WHERE user_id = $1 AND wallet_type = 'buyer_cash'`,
        [BUYER_USER_ID],
      )
      expect(Number(walletResult.rows[0]!.balance_usd_cents)).toBe(5100)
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
