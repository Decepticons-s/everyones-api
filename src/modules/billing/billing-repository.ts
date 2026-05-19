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

export type CreditSupplierShareForUsageResult = 'settled' | 'not_eligible'

export type BillingRepository = Readonly<{
  getBuyerBalanceUsdCents: (buyerUserId: string) => Promise<number | null>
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

export function createBillingRepository(client: DatabaseClient): BillingRepository {
  return Object.freeze({
    getBuyerBalanceUsdCents: async (buyerUserId) => {
      const result = await client.query<WalletRow>(
        `
SELECT id, balance_usd_cents
FROM wallets
WHERE user_id = $1
  AND wallet_type = 'buyer_cash'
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
