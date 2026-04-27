import { describe, expect, test } from 'vitest'

import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'

describe('admin manual in-memory sliding-window rate limiter', () => {
  test('allows requests until maxRequestsPerWindow then denies within window', () => {
    let now = 1_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 20_000,
      maxEntries: 10,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-a')).toBe(false)
  })

  test('stale-key eviction removes old entries and keeps map bounded', () => {
    let now = 10_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 2,
      staleKeyTtlMs: 10_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-b')).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 10_100
    expect(limiter.shouldAllowByKey('key-c')).toBe(true)
    expect(limiter.getEntryCount()).toBe(1)
    expect(limiter.hasEntry('key-a')).toBe(false)
    expect(limiter.hasEntry('key-b')).toBe(false)
    expect(limiter.hasEntry('key-c')).toBe(true)
  })

  test('maxEntries evicts oldest active key when inserting a new key', () => {
    let now = 20_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-b')).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 100
    expect(limiter.shouldAllowByKey('key-c')).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)
    expect(limiter.hasEntry('key-a')).toBe(false)
    expect(limiter.hasEntry('key-b')).toBe(true)
    expect(limiter.hasEntry('key-c')).toBe(true)
  })

  test('updating an existing key at max capacity does not evict unrelated keys', () => {
    let now = 30_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 2,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-b')).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    now += 100
    expect(limiter.shouldAllowByKey('key-a')).toBe(true)

    expect(limiter.getEntryCount()).toBe(2)
    expect(limiter.hasEntry('key-a')).toBe(true)
    expect(limiter.hasEntry('key-b')).toBe(true)
  })

  test('denied request updates lastSeenAt without appending a new timestamp', () => {
    let now = 10_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 1,
      staleKeyTtlMs: 300,
      maxEntries: 10,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)

    now = 10_100
    expect(limiter.shouldAllowByKey('key-a')).toBe(false)

    now = 10_350
    expect(limiter.shouldAllowByKey('key-a')).toBe(false)

    now = 15_100
    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
  })

  test('reset clears state', () => {
    let now = 40_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 2,
      staleKeyTtlMs: 60_000,
      maxEntries: 10,
    })

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    now += 100
    expect(limiter.shouldAllowByKey('key-b')).toBe(true)
    expect(limiter.getEntryCount()).toBe(2)

    limiter.reset()

    expect(limiter.getEntryCount()).toBe(0)
    expect(limiter.hasEntry('key-a')).toBe(false)
    expect(limiter.hasEntry('key-b')).toBe(false)
  })

  test('hasEntry and getEntryCount reflect state changes', () => {
    let now = 50_000
    const limiter = createAdminManualInMemorySlidingWindowRateLimiter({
      now: () => now,
      windowMs: 5_000,
      maxRequestsPerWindow: 2,
      staleKeyTtlMs: 500,
      maxEntries: 10,
    })

    expect(limiter.getEntryCount()).toBe(0)
    expect(limiter.hasEntry('key-a')).toBe(false)

    expect(limiter.shouldAllowByKey('key-a')).toBe(true)
    expect(limiter.getEntryCount()).toBe(1)
    expect(limiter.hasEntry('key-a')).toBe(true)

    now += 600
    expect(limiter.shouldAllowByKey('key-b')).toBe(true)
    expect(limiter.getEntryCount()).toBe(1)
    expect(limiter.hasEntry('key-a')).toBe(false)
    expect(limiter.hasEntry('key-b')).toBe(true)
  })

  test('throws invalid_rate_limiter_configuration for representative invalid field', () => {
    expect(() =>
      createAdminManualInMemorySlidingWindowRateLimiter({
        windowMs: 0,
        maxRequestsPerWindow: 3,
        staleKeyTtlMs: 60_000,
        maxEntries: 5_000,
      }),
    ).toThrow('invalid_rate_limiter_configuration')
  })
})
