import type { DatabaseClient } from '@/modules/database/postgres'

export type TierPricing = Readonly<{
  tier: string
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  supplierSharePct: number
}>

export type ChargeForRequestInput = Readonly<{
  buyerUserId: string
  supplierUserId: string
  tier: string
  inputTokens: number
  outputTokens: number
  gatewayRequestId: string
}>

export type AdminTopUpInput = Readonly<{
  buyerUserId: string
  amountUsdCents: number
}>

export type BillingRepository = Readonly<{
  getBuyerBalanceUsdCents: (buyerUserId: string) => Promise<number | null>
  getTierPricing: (tier: string) => Promise<TierPricing | null>
  chargeForRequest: (input: ChargeForRequestInput) => Promise<void>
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

    chargeForRequest: async (input) => {
      const pricing = await getTierPricingForCharge(client, input.tier)

      if (!pricing) {
        return
      }

      const chargeUsdCents = computeChargeUsdCents(input.inputTokens, input.outputTokens, pricing)
      const supplierShareUsdCents = computeSupplierShareUsdCents(chargeUsdCents, pricing.supplierSharePct)

      await client.query('BEGIN')

      try {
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

        if (supplierShareUsdCents > 0) {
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

          if (supplierResult.rows.length > 0) {
            const supplierWalletId = supplierResult.rows[0]!.id
            const supplierBalanceAfter = toSafeInteger(supplierResult.rows[0]!.balance_usd_cents)

            await client.query(
              `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ($1, $2, $3, $4, 'supplier_payout', $5)
`,
              [crypto.randomUUID(), supplierWalletId, supplierShareUsdCents, supplierBalanceAfter, input.gatewayRequestId],
            )
          }
        }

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

    adminTopUp: async (input) => {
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

      return balanceAfter
    },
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

export function computeChargeUsdCents(inputTokens: number, outputTokens: number, pricing: TierPricing): number {
  const totalCents = (inputTokens * pricing.inputUsdCentsPer1k + outputTokens * pricing.outputUsdCentsPer1k) / 1000
  return Math.max(1, Math.ceil(totalCents))
}

export function computeSupplierShareUsdCents(chargeUsdCents: number, supplierSharePct: number): number {
  return Math.floor((chargeUsdCents * supplierSharePct) / 100)
}

function toSafeInteger(value: string | number): number {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : value
  return Number.isSafeInteger(n) ? n : 0
}

function toSafeFloat(value: string | number): number {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value
  return Number.isFinite(n) ? n : 0
}
