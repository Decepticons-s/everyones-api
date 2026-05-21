import type { DatabaseClient } from '@/modules/database/postgres'

export type TierPricing = Readonly<{
  tier: string
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  supplierSharePct: number
}>

export type ModelPricing = Readonly<{
  inputRatio: number
  outputRatio: number
}>

export const DEFAULT_MODEL_PRICING: ModelPricing = Object.freeze({
  inputRatio: 1.0,
  outputRatio: 1.0,
})

export type ChargeForRequestInput = Readonly<{
  buyerUserId: string
  tier: string
  model: string
  inputTokens: number
  outputTokens: number
  gatewayRequestId: string
}>

export type CreditSupplierShareForUsageInput = Readonly<{
  supplierUserId: string
  tier: string
  model: string
  inputTokens: number
  outputTokens: number
  gatewayRequestId: string
}>

export type AdminTopUpInput = Readonly<{
  buyerUserId: string
  amountUsdCents: number
}>

export type BuyerTransactionReason = 'admin_topup' | 'request_charge' | 'supplier_payout'
export type AdminWalletType = 'buyer_cash' | 'supplier_payable' | 'platform_revenue'
export type AdminWalletStatus = 'active' | 'frozen' | 'closed'
export type AdminBuyerKeyStatus = 'active' | 'revoked' | 'disabled'

export type AdminWalletView = Readonly<{
  id: string
  userId: string
  userDisplayName: string
  walletType: AdminWalletType
  currency: 'USD'
  status: AdminWalletStatus
  balanceUsdCents: number
  updatedAt: string
}>

export type BuyerTransactionRecord = Readonly<{
  id: string
  amountUsdCents: number
  balanceAfterUsdCents: number
  reason: BuyerTransactionReason
  gatewayRequestId: string | null
  createdAt: string
}>

export type AdminBuyerUsageView = Readonly<{
  buyerUserId: string
  buyerDisplayName: string
  keyId: string
  keyPrefix: string
  keyName: string | null
  keyStatus: AdminBuyerKeyStatus
  selectedTier: string
  requestCount: number
  spentUsdCents: number
  lastRequestAt: string | null
  lastUsedAt: string | null
}>

export type BuyerTransactionsResult = Readonly<{
  transactions: readonly BuyerTransactionRecord[]
  spentLast7dUsdCents: number
}>

export type CreditSupplierShareForUsageResult = 'settled' | 'not_eligible'

export type BillingRepository = Readonly<{
  getBuyerBalanceUsdCents: (buyerUserId: string) => Promise<number | null>
  listAdminWallets: () => Promise<readonly AdminWalletView[]>
  listAdminBuyerUsage: () => Promise<readonly AdminBuyerUsageView[]>
  listBuyerTransactions: (buyerUserId: string) => Promise<BuyerTransactionsResult>
  getTierPricing: (tier: string) => Promise<TierPricing | null>
  getModelPricing: (modelName: string) => Promise<ModelPricing>
  chargeForRequest: (input: ChargeForRequestInput) => Promise<void>
  creditSupplierShareForUsage: (input: CreditSupplierShareForUsageInput) => Promise<CreditSupplierShareForUsageResult>
  adminTopUp: (input: AdminTopUpInput) => Promise<number>
}>

type WalletRow = Readonly<{
  id: string
  balance_usd_cents: string | number
}>

type TierPricingRow = Readonly<{
  tier: string
  input_usd_cents_per_1k: string | number
  output_usd_cents_per_1k: string | number
  supplier_share_pct: string | number
}>

type ModelPricingRow = Readonly<{
  input_ratio: string | number
  output_ratio: string | number
}>

type AdminWalletRow = Readonly<{
  id: string
  user_id: string
  user_display_name: string
  wallet_type: AdminWalletType
  currency: 'USD'
  status: AdminWalletStatus
  balance_usd_cents: string | number
  updated_at: string | Date
}>

type BuyerTransactionRow = Readonly<{
  id: string
  amount_usd_cents: string | number
  balance_after_usd_cents: string | number
  reason: BuyerTransactionReason
  gateway_request_id: string | null
  created_at: string | Date
}>

type AdminBuyerUsageRow = Readonly<{
  buyer_user_id: string
  buyer_display_name: string
  key_id: string
  key_prefix: string
  key_name: string | null
  key_status: AdminBuyerKeyStatus
  selected_tier: string
  request_count: string | number
  spent_usd_cents: string | number
  last_request_at: string | Date | null
  last_used_at: string | Date | null
}>

type BuyerSpentSummaryRow = Readonly<{
  spent_last_7d_usd_cents: string | number
}>

const ADMIN_WALLET_LIMIT = 50
export const ADMIN_BUYER_USAGE_LIMIT = 100
const BUYER_TRANSACTION_LIMIT = 20

export function createBillingRepository(client: DatabaseClient): BillingRepository {
  return Object.freeze({
    getBuyerBalanceUsdCents: async (buyerUserId) => {
      const result = await client.query<WalletRow>(
        `
SELECT id, balance_usd_cents
FROM wallets
WHERE user_id = $1
  AND wallet_type = 'buyer_cash'
  AND currency = 'USD'
  AND status = 'active'
LIMIT 1
`,
        [buyerUserId],
      )

      const row = result.rows[0]
      if (!row) {
        return null
      }

      return toSafeInteger(row.balance_usd_cents)
    },

    listAdminWallets: async () => {
      const result = await client.query<AdminWalletRow>(
        `
SELECT
  wallets.id,
  wallets.user_id,
  users.display_name AS user_display_name,
  wallets.wallet_type,
  wallets.currency,
  wallets.status,
  wallets.balance_usd_cents,
  wallets.updated_at
FROM wallets
INNER JOIN users ON users.id = wallets.user_id
WHERE wallets.currency = 'USD'
ORDER BY wallets.updated_at DESC, wallets.id DESC
LIMIT $1
`,
        [ADMIN_WALLET_LIMIT],
      )

      return Object.freeze(result.rows.map(mapAdminWalletRow))
    },

    listAdminBuyerUsage: async () => {
      const result = await client.query<AdminBuyerUsageRow>(
        `
SELECT
  buyer_api_keys.buyer_user_id,
  users.display_name AS buyer_display_name,
  buyer_api_keys.id AS key_id,
  buyer_api_keys.key_prefix,
  buyer_api_keys.name AS key_name,
  buyer_api_keys.status AS key_status,
  buyer_api_keys.selected_tier,
  COUNT(gateway_requests.id) AS request_count,
  COALESCE(ABS(SUM(CASE
    WHEN wallet_transactions.reason = 'request_charge' AND wallet_transactions.amount_usd_cents < 0
      THEN wallet_transactions.amount_usd_cents
    ELSE 0
  END)), 0) AS spent_usd_cents,
  MAX(gateway_requests.started_at) AS last_request_at,
  buyer_api_keys.last_used_at
FROM buyer_api_keys
INNER JOIN users ON users.id = buyer_api_keys.buyer_user_id
  AND users.status = 'active'
INNER JOIN user_roles ON user_roles.user_id = buyer_api_keys.buyer_user_id
  AND user_roles.role_id = '00000000-0000-0000-0000-000000000001'
LEFT JOIN gateway_requests ON gateway_requests.buyer_api_key_id = buyer_api_keys.id
LEFT JOIN wallet_transactions ON wallet_transactions.gateway_request_id = gateway_requests.id
  AND wallet_transactions.reason = 'request_charge'
GROUP BY
  buyer_api_keys.buyer_user_id,
  users.display_name,
  buyer_api_keys.id,
  buyer_api_keys.key_prefix,
  buyer_api_keys.name,
  buyer_api_keys.status,
  buyer_api_keys.selected_tier,
  buyer_api_keys.last_used_at,
  buyer_api_keys.created_at
ORDER BY spent_usd_cents DESC, last_request_at DESC NULLS LAST, buyer_api_keys.created_at DESC, buyer_api_keys.id DESC
LIMIT $1
`,
        [ADMIN_BUYER_USAGE_LIMIT],
      )

      return Object.freeze(result.rows.map(mapAdminBuyerUsageRow))
    },

    listBuyerTransactions: async (buyerUserId) => {
      const [transactionsResult, spentResult] = await Promise.all([
        client.query<BuyerTransactionRow>(
          `
SELECT
  wallet_transactions.id,
  wallet_transactions.amount_usd_cents,
  wallet_transactions.balance_after_usd_cents,
  wallet_transactions.reason,
  wallet_transactions.gateway_request_id,
  wallet_transactions.created_at
FROM wallet_transactions
INNER JOIN wallets ON wallets.id = wallet_transactions.wallet_id
WHERE wallets.user_id = $1
  AND wallets.wallet_type = 'buyer_cash'
  AND wallets.currency = 'USD'
  AND wallets.status = 'active'
ORDER BY wallet_transactions.created_at DESC, wallet_transactions.id DESC
LIMIT $2
`,
          [buyerUserId, BUYER_TRANSACTION_LIMIT],
        ),
        client.query<BuyerSpentSummaryRow>(
          `
SELECT COALESCE(ABS(SUM(wallet_transactions.amount_usd_cents)), 0) AS spent_last_7d_usd_cents
FROM wallet_transactions
INNER JOIN wallets ON wallets.id = wallet_transactions.wallet_id
WHERE wallets.user_id = $1
  AND wallets.wallet_type = 'buyer_cash'
  AND wallets.currency = 'USD'
  AND wallets.status = 'active'
  AND wallet_transactions.reason = 'request_charge'
  AND wallet_transactions.amount_usd_cents < 0
  AND wallet_transactions.created_at >= NOW() - INTERVAL '7 days'
`,
          [buyerUserId],
        ),
      ])

      return Object.freeze({
        transactions: Object.freeze(transactionsResult.rows.map(mapBuyerTransactionRow)),
        spentLast7dUsdCents: toSafeInteger(spentResult.rows[0]?.spent_last_7d_usd_cents ?? 0),
      })
    },

    getTierPricing: async (tier) => {
      const result = await client.query<TierPricingRow>(
        `
SELECT tier, input_usd_cents_per_1k, output_usd_cents_per_1k, supplier_share_pct
FROM pool_tier_pricing
WHERE tier = $1
  AND status = 'active'
LIMIT 1
`,
        [tier],
      )

      const row = result.rows[0]
      if (!row) {
        return null
      }

      return Object.freeze({
        tier: row.tier,
        inputUsdCentsPer1k: toSafeInteger(row.input_usd_cents_per_1k),
        outputUsdCentsPer1k: toSafeInteger(row.output_usd_cents_per_1k),
        supplierSharePct: toSafeFloat(row.supplier_share_pct),
      })
    },

    getModelPricing: async (modelName) => {
      return fetchModelPricing(client, modelName)
    },

    chargeForRequest: async (input) => {
      const pricing = await getTierPricingForCharge(client, input.tier)

      if (!pricing) {
        throw new Error('tier_pricing_not_found')
      }

      const modelPricing = await fetchModelPricing(client, input.model)
      const chargeUsdCents = computeChargeUsdCents(input.inputTokens, input.outputTokens, pricing, modelPricing)

      await client.query('BEGIN')

      try {
        const existingChargeResult = await client.query<{ id: string }>(
          `
SELECT id
FROM wallet_transactions
WHERE gateway_request_id = $1
  AND reason = 'request_charge'
LIMIT 1
`,
          [input.gatewayRequestId],
        )

        if (existingChargeResult.rows.length > 0) {
          await client.query('ROLLBACK')
          return
        }

        const gatewayResult = await client.query<{ id: string }>(
          `
UPDATE gateway_requests
SET updated_at = NOW()
WHERE id = $1
RETURNING id
`,
          [input.gatewayRequestId],
        )

        if (gatewayResult.rows.length === 0) {
          await client.query('ROLLBACK')
          throw new Error('gateway_request_not_found')
        }

        const buyerResult = await client.query<WalletRow>(
          `
UPDATE wallets
SET balance_usd_cents = balance_usd_cents - $1,
    updated_at = NOW()
WHERE user_id = $2
  AND wallet_type = 'buyer_cash'
  AND currency = 'USD'
  AND status = 'active'
  AND balance_usd_cents >= $1
RETURNING id, balance_usd_cents
`,
          [chargeUsdCents, input.buyerUserId],
        )

        if (buyerResult.rows.length === 0) {
          await client.query('ROLLBACK')
          throw new Error('buyer_insufficient_balance')
        }

        const buyerWalletId = buyerResult.rows[0]!.id
        const buyerBalanceAfter = toSafeInteger(buyerResult.rows[0]!.balance_usd_cents)

        await client.query(
          `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ($1, $2, $3, $4, 'request_charge', $5)
`,
          [crypto.randomUUID(), buyerWalletId, -chargeUsdCents, buyerBalanceAfter, input.gatewayRequestId],
        )

        await client.query('COMMIT')
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Best-effort rollback.
        }

        throw error
      }
    },

    creditSupplierShareForUsage: async (input) => {
      const pricing = await getTierPricingForCharge(client, input.tier)

      if (!pricing) {
        throw new Error('tier_pricing_not_found')
      }

      const modelPricing = await fetchModelPricing(client, input.model)
      const chargeUsdCents = computeChargeUsdCents(input.inputTokens, input.outputTokens, pricing, modelPricing)
      const supplierShareUsdCents = computeSupplierShareUsdCents(chargeUsdCents, pricing.supplierSharePct)

      await client.query('BEGIN')

      try {
        const gatewayResult = await client.query<{ id: string }>(
          `
UPDATE gateway_requests
SET supplier_payout_state = 'settled',
    updated_at = NOW()
WHERE id = $1
  AND status = 'completed'
  AND supplier_payout_state = 'pending'
  AND EXISTS (
    SELECT 1
    FROM wallet_transactions
    WHERE gateway_request_id = $1
      AND reason = 'request_charge'
  )
RETURNING id
`,
          [input.gatewayRequestId],
        )

        if (gatewayResult.rows.length === 0) {
          await client.query('ROLLBACK')
          return 'not_eligible'
        }

        if (supplierShareUsdCents <= 0) {
          await client.query('COMMIT')
          return 'settled'
        }

        const supplierResult = await client.query<WalletRow>(
          `
UPDATE wallets
SET balance_usd_cents = balance_usd_cents + $1,
    updated_at = NOW()
WHERE user_id = $2
  AND wallet_type = 'supplier_payable'
  AND currency = 'USD'
  AND status = 'active'
RETURNING id, balance_usd_cents
`,
          [supplierShareUsdCents, input.supplierUserId],
        )

        if (supplierResult.rows.length === 0) {
          await client.query('ROLLBACK')
          throw new Error('supplier_wallet_not_found')
        }

        const supplierWalletId = supplierResult.rows[0]!.id
        const supplierBalanceAfter = toSafeInteger(supplierResult.rows[0]!.balance_usd_cents)

        await client.query(
          `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ($1, $2, $3, $4, 'supplier_payout', $5)
`,
          [crypto.randomUUID(), supplierWalletId, supplierShareUsdCents, supplierBalanceAfter, input.gatewayRequestId],
        )

        await client.query('COMMIT')
        return 'settled'
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Best-effort rollback.
        }

        throw error
      }
    },

    adminTopUp: async (input) => {
      await client.query('BEGIN')

      try {
        const result = await client.query<WalletRow>(
          `
UPDATE wallets
SET balance_usd_cents = balance_usd_cents + $1,
    updated_at = NOW()
WHERE user_id = $2
  AND wallet_type = 'buyer_cash'
  AND currency = 'USD'
  AND status = 'active'
RETURNING id, balance_usd_cents
`,
          [input.amountUsdCents, input.buyerUserId],
        )

        if (result.rows.length === 0) {
          await client.query('ROLLBACK')
          throw new Error('buyer_wallet_not_found')
        }

        const walletId = result.rows[0]!.id
        const balanceAfter = toSafeInteger(result.rows[0]!.balance_usd_cents)

        await client.query(
          `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason)
VALUES ($1, $2, $3, $4, 'admin_topup')
`,
          [crypto.randomUUID(), walletId, input.amountUsdCents, balanceAfter],
        )

        await client.query('COMMIT')
        return balanceAfter
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Best-effort rollback.
        }

        throw error
      }
    },
  })
}

function mapAdminWalletRow(row: AdminWalletRow): AdminWalletView {
  return Object.freeze({
    id: row.id,
    userId: row.user_id,
    userDisplayName: row.user_display_name,
    walletType: row.wallet_type,
    currency: row.currency,
    status: row.status,
    balanceUsdCents: toSafeInteger(row.balance_usd_cents),
    updatedAt: toIsoString(row.updated_at),
  })
}

function mapAdminBuyerUsageRow(row: AdminBuyerUsageRow): AdminBuyerUsageView {
  return Object.freeze({
    buyerUserId: row.buyer_user_id,
    buyerDisplayName: row.buyer_display_name,
    keyId: row.key_id,
    keyPrefix: row.key_prefix,
    keyName: row.key_name,
    keyStatus: row.key_status,
    selectedTier: row.selected_tier,
    requestCount: toSafeInteger(row.request_count),
    spentUsdCents: toSafeInteger(row.spent_usd_cents),
    lastRequestAt: row.last_request_at ? toIsoString(row.last_request_at) : null,
    lastUsedAt: row.last_used_at ? toIsoString(row.last_used_at) : null,
  })
}

function mapBuyerTransactionRow(row: BuyerTransactionRow): BuyerTransactionRecord {
  return Object.freeze({
    id: row.id,
    amountUsdCents: toSafeInteger(row.amount_usd_cents),
    balanceAfterUsdCents: toSafeInteger(row.balance_after_usd_cents),
    reason: row.reason,
    gatewayRequestId: row.gateway_request_id,
    createdAt: toIsoString(row.created_at),
  })
}

async function fetchModelPricing(client: DatabaseClient, modelName: string): Promise<ModelPricing> {
  const result = await client.query<ModelPricingRow>(
    `
SELECT input_ratio, output_ratio
FROM model_catalog
WHERE model_name = $1
  AND status = 'active'
LIMIT 1
`,
    [modelName],
  )

  const row = result.rows[0]
  if (!row) {
    return DEFAULT_MODEL_PRICING
  }

  return Object.freeze({
    inputRatio: toSafePositiveFloat(row.input_ratio),
    outputRatio: toSafePositiveFloat(row.output_ratio),
  })
}

async function getTierPricingForCharge(client: DatabaseClient, tier: string): Promise<TierPricing | null> {
  const result = await client.query<TierPricingRow>(
    `
SELECT tier, input_usd_cents_per_1k, output_usd_cents_per_1k, supplier_share_pct
FROM pool_tier_pricing
WHERE tier = $1
  AND status = 'active'
LIMIT 1
`,
    [tier],
  )

  const row = result.rows[0]
  if (!row) {
    return null
  }

  return Object.freeze({
    tier: row.tier,
    inputUsdCentsPer1k: toSafeInteger(row.input_usd_cents_per_1k),
    outputUsdCentsPer1k: toSafeInteger(row.output_usd_cents_per_1k),
    supplierSharePct: toSafeFloat(row.supplier_share_pct),
  })
}

export function computeChargeUsdCents(
  inputTokens: number,
  outputTokens: number,
  pricing: TierPricing,
  modelPricing: ModelPricing = DEFAULT_MODEL_PRICING,
): number {
  const effectiveInputRate = pricing.inputUsdCentsPer1k * modelPricing.inputRatio
  const effectiveOutputRate = pricing.outputUsdCentsPer1k * modelPricing.outputRatio
  const totalCents = (inputTokens * effectiveInputRate + outputTokens * effectiveOutputRate) / 1000
  return Math.max(1, Math.ceil(totalCents))
}

export function computeSupplierShareUsdCents(chargeUsdCents: number, supplierSharePct: number): number {
  return Math.floor((chargeUsdCents * supplierSharePct) / 100)
}

function toSafeInteger(value: string | number): number {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : value

  if (!Number.isSafeInteger(n)) {
    throw new Error('billing_repository_invalid_number')
  }

  return n
}

function toIsoString(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()

  if (!Number.isFinite(timestamp)) {
    throw new Error('billing_repository_invalid_date')
  }

  return date.toISOString()
}

function toSafeFloat(value: string | number): number {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value

  if (!Number.isFinite(n)) {
    throw new Error('billing_repository_invalid_number')
  }

  return n
}

function toSafePositiveFloat(value: string | number): number {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value

  if (!Number.isFinite(n) || n <= 0) {
    throw new Error('billing_repository_invalid_positive_number')
  }

  return n
}
