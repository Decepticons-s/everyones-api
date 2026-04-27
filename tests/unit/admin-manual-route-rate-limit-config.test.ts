import { describe, expect, test } from 'vitest'

import {
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
} from '@/modules/admin/admin-manual-route-rate-limit-config'

describe('admin manual route rate limit config', () => {
  test('exports frozen shared defaults for manual admin routes', () => {
    expect(ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS).toEqual({
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 5_000,
    })
    expect(Object.isFrozen(ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS)).toBe(true)
  })

  test('exports frozen authorized-route config with higher max requests and same remaining defaults', () => {
    expect(ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG).toEqual({
      windowMs: 5_000,
      maxRequestsPerWindow: 30,
      staleKeyTtlMs: 60_000,
      maxEntries: 5_000,
    })
    expect(Object.isFrozen(ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG)).toBe(true)
  })

  test('keeps shared defaults immutable when mutating authorized config fails', () => {
    expect(() => {
      ;(ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG as { maxRequestsPerWindow: number }).maxRequestsPerWindow = 999
    }).toThrow()

    expect(ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS).toEqual({
      windowMs: 5_000,
      maxRequestsPerWindow: 3,
      staleKeyTtlMs: 60_000,
      maxEntries: 5_000,
    })
  })
})
