import { describe, expect, test } from 'vitest'

import { createAdminManualHealthRefreshRateLimiter } from '@/modules/admin/admin-manual-health-refresh-rate-limiter'

describe('admin manual health refresh rate limiter', () => {
  test.each([
    { overrides: { windowMs: 0 }, field: 'windowMs' },
    { overrides: { windowMs: Number.NaN }, field: 'windowMs' },
    { overrides: { staleKeyTtlMs: 0 }, field: 'staleKeyTtlMs' },
    { overrides: { staleKeyTtlMs: Number.POSITIVE_INFINITY }, field: 'staleKeyTtlMs' },
    { overrides: { maxEntries: 0 }, field: 'maxEntries' },
    { overrides: { maxEntries: 1.5 }, field: 'maxEntries' },
    { overrides: { maxRequestsPerWindow: 0 }, field: 'maxRequestsPerWindow' },
    { overrides: { maxRequestsPerWindow: -1 }, field: 'maxRequestsPerWindow' },
  ])('throws when configuration is invalid for $field', ({ overrides }) => {
    expect(() =>
      createAdminManualHealthRefreshRateLimiter({
        windowMs: 5_000,
        maxRequestsPerWindow: 3,
        staleKeyTtlMs: 60_000,
        maxEntries: 5_000,
        ...overrides,
      }),
    ).toThrow('invalid_rate_limiter_configuration')
  })
  test('denies request after max requests within the configured window', () => {
    let now = 1_000
    const limiter = createAdminManualHealthRefreshRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 20_000,
      maxEntries: 10,
    })

    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(false)
  })

  test('evicts stale keys and keeps map bounded by max entries', () => {
    let now = 10_000
    const limiter = createAdminManualHealthRefreshRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 2,
      staleKeyTtlMs: 10_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000002' })).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 10_100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000003' })).toBe(true)
    expect(limiter.getEntryCount()).toBe(1)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000001')).toBe(false)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000002')).toBe(false)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000003')).toBe(true)
  })

  test('evicts oldest active key when at max entries and no stale key is available', () => {
    let now = 20_000
    const limiter = createAdminManualHealthRefreshRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000002' })).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000003' })).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000001')).toBe(false)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000002')).toBe(true)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000003')).toBe(true)
  })

  test('does not evict unrelated keys when updating an existing key at max capacity', () => {
    let now = 30_000
    const limiter = createAdminManualHealthRefreshRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)
    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000002' })).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 100
    expect(limiter.shouldAllow({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).toBe(true)

    expect(limiter.getEntryCount()).toBe(2)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000001')).toBe(true)
    expect(limiter.hasEntry('40000000-0000-0000-0000-000000000002')).toBe(true)
  })
})
