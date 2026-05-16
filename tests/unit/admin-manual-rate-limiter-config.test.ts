import { describe, expect, test } from 'vitest'

import {
  assertValidAdminManualRateLimiterConfiguration,
  type AdminManualRateLimiterConfiguration,
} from '@/modules/admin/admin-manual-rate-limiter-config'

describe('admin manual rate limiter config', () => {
  test('accepts a valid configuration', () => {
    const configuration: AdminManualRateLimiterConfiguration = {
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 5_000,
    }

    expect(() => assertValidAdminManualRateLimiterConfiguration(configuration)).not.toThrow()
  })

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
    const configuration: AdminManualRateLimiterConfiguration = {
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 5_000,
      ...overrides,
    }

    expect(() => assertValidAdminManualRateLimiterConfiguration(configuration)).toThrow(
      'invalid_rate_limiter_configuration',
    )
  })
})
