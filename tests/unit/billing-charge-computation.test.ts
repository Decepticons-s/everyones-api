import { describe, expect, test } from 'vitest'

import { computeChargeUsdCents, computeSupplierShareUsdCents } from '@/modules/billing/billing-repository'
import type { TierPricing } from '@/modules/billing/billing-repository'

const PLUS_PRICING: TierPricing = Object.freeze({
  tier: 'plus',
  inputUsdCentsPer1k: 1,
  outputUsdCentsPer1k: 3,
  supplierSharePct: 70,
})

const PRO_PRICING: TierPricing = Object.freeze({
  tier: 'pro',
  inputUsdCentsPer1k: 2,
  outputUsdCentsPer1k: 5,
  supplierSharePct: 70,
})

describe('computeChargeUsdCents', () => {
  test('returns minimum 1 cent for tiny requests', () => {
    expect(computeChargeUsdCents(1, 1, PLUS_PRICING)).toBe(1)
  })

  test('rounds up fractional cents', () => {
    // 100 input * 1/1000 + 100 output * 3/1000 = 0.4 → ceil → 1
    expect(computeChargeUsdCents(100, 100, PLUS_PRICING)).toBe(1)
  })

  test('computes correctly for typical request', () => {
    // 500 input * 1/1000 + 1000 output * 3/1000 = 0.5 + 3 = 3.5 → ceil → 4
    expect(computeChargeUsdCents(500, 1000, PLUS_PRICING)).toBe(4)
  })

  test('computes correctly for large request', () => {
    // 10000 input * 1/1000 + 10000 output * 3/1000 = 10 + 30 = 40
    expect(computeChargeUsdCents(10_000, 10_000, PLUS_PRICING)).toBe(40)
  })

  test('uses correct rates for pro tier', () => {
    // 500 * 2/1000 + 1000 * 5/1000 = 1 + 5 = 6
    expect(computeChargeUsdCents(500, 1000, PRO_PRICING)).toBe(6)
  })

  test('handles zero tokens with minimum 1 cent', () => {
    expect(computeChargeUsdCents(0, 0, PLUS_PRICING)).toBe(1)
  })

  test('handles only input tokens', () => {
    // 1000 * 1/1000 = 1
    expect(computeChargeUsdCents(1000, 0, PLUS_PRICING)).toBe(1)
  })

  test('handles only output tokens', () => {
    // 1000 * 3/1000 = 3
    expect(computeChargeUsdCents(0, 1000, PLUS_PRICING)).toBe(3)
  })
})

describe('computeSupplierShareUsdCents', () => {
  test('returns 70% floored for even amounts', () => {
    expect(computeSupplierShareUsdCents(10, 70)).toBe(7)
  })

  test('floors partial cents', () => {
    // 1 * 70 / 100 = 0.7 → floor → 0
    expect(computeSupplierShareUsdCents(1, 70)).toBe(0)
  })

  test('handles 100% share', () => {
    expect(computeSupplierShareUsdCents(100, 100)).toBe(100)
  })

  test('handles 0% share', () => {
    expect(computeSupplierShareUsdCents(100, 0)).toBe(0)
  })

  test('floors fractional result', () => {
    // 4 * 70 / 100 = 2.8 → floor → 2
    expect(computeSupplierShareUsdCents(4, 70)).toBe(2)
  })

  test('returns 0 for zero charge', () => {
    expect(computeSupplierShareUsdCents(0, 70)).toBe(0)
  })
})
