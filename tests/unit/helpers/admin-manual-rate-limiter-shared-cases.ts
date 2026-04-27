import { describe, expect, test } from 'vitest'

type LimiterConfig = {
  now?: () => number
  windowMs: number
  maxRequestsPerWindow: number
  staleKeyTtlMs: number
  maxEntries: number
}

type RateLimiter<Input> = {
  shouldAllow: (input: Input) => boolean
  getEntryCount: () => number
  hasEntry: (key: string) => boolean
}

type SharedRateLimiterCasesParams<Input> = {
  suiteName: string
  createRateLimiter: (config: LimiterConfig) => RateLimiter<Input>
  buildInput: (key: string) => Input
  primaryKey: string
  secondaryKey: string
  tertiaryKey: string
}

const INVALID_CONFIGURATION_CASES: Array<{
  overrides: Partial<LimiterConfig>
  field: keyof LimiterConfig
}> = [
  { overrides: { windowMs: 0 }, field: 'windowMs' },
  { overrides: { windowMs: Number.NaN }, field: 'windowMs' },
  { overrides: { staleKeyTtlMs: 0 }, field: 'staleKeyTtlMs' },
  { overrides: { staleKeyTtlMs: Number.POSITIVE_INFINITY }, field: 'staleKeyTtlMs' },
  { overrides: { maxEntries: 0 }, field: 'maxEntries' },
  { overrides: { maxEntries: 1.5 }, field: 'maxEntries' },
  { overrides: { maxRequestsPerWindow: 0 }, field: 'maxRequestsPerWindow' },
  { overrides: { maxRequestsPerWindow: -1 }, field: 'maxRequestsPerWindow' },
]

export function runAdminManualRateLimiterSharedCases<Input>({
  suiteName,
  createRateLimiter,
  buildInput,
  primaryKey,
  secondaryKey,
  tertiaryKey,
}: SharedRateLimiterCasesParams<Input>): void {
  describe(suiteName, () => {
    test.each(INVALID_CONFIGURATION_CASES)('throws when configuration is invalid for $field', ({ overrides }) => {
      expect(() =>
        createRateLimiter({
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
      const limiter = createRateLimiter({
        now: () => now,
        windowMs: 5_000,
        maxRequestsPerWindow: 3,
        staleKeyTtlMs: 20_000,
        maxEntries: 10,
      })

      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(false)
    })

    test('evicts stale keys and keeps map bounded by max entries', () => {
      let now = 10_000
      const limiter = createRateLimiter({
        now: () => now,
        windowMs: 5_000,
        maxRequestsPerWindow: 2,
        staleKeyTtlMs: 10_000,
        maxEntries: 2,
      })

      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(secondaryKey))).toBe(true)
      expect(limiter.getEntryCount()).toBe(2)

      now += 10_100
      expect(limiter.shouldAllow(buildInput(tertiaryKey))).toBe(true)
      expect(limiter.getEntryCount()).toBe(1)
      expect(limiter.hasEntry(primaryKey)).toBe(false)
      expect(limiter.hasEntry(secondaryKey)).toBe(false)
      expect(limiter.hasEntry(tertiaryKey)).toBe(true)
    })

    test('evicts oldest active key when at max entries and no stale key is available', () => {
      let now = 20_000
      const limiter = createRateLimiter({
        now: () => now,
        windowMs: 5_000,
        maxRequestsPerWindow: 3,
        staleKeyTtlMs: 60_000,
        maxEntries: 2,
      })

      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(secondaryKey))).toBe(true)
      expect(limiter.getEntryCount()).toBe(2)

      now += 100
      expect(limiter.shouldAllow(buildInput(tertiaryKey))).toBe(true)
      expect(limiter.getEntryCount()).toBe(2)
      expect(limiter.hasEntry(primaryKey)).toBe(false)
      expect(limiter.hasEntry(secondaryKey)).toBe(true)
      expect(limiter.hasEntry(tertiaryKey)).toBe(true)
    })

    test('does not evict unrelated keys when updating an existing key at max capacity', () => {
      let now = 30_000
      const limiter = createRateLimiter({
        now: () => now,
        windowMs: 5_000,
        maxRequestsPerWindow: 3,
        staleKeyTtlMs: 60_000,
        maxEntries: 2,
      })

      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)
      now += 100
      expect(limiter.shouldAllow(buildInput(secondaryKey))).toBe(true)
      expect(limiter.getEntryCount()).toBe(2)

      now += 100
      expect(limiter.shouldAllow(buildInput(primaryKey))).toBe(true)

      expect(limiter.getEntryCount()).toBe(2)
      expect(limiter.hasEntry(primaryKey)).toBe(true)
      expect(limiter.hasEntry(secondaryKey)).toBe(true)
    })
  })
}
