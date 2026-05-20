import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'b'.repeat(32)
const supplierUserId = '10000000-0000-4000-8000-000000000811'
const databaseClient = Object.freeze({ query: vi.fn() }) as unknown as DatabaseClient
const summaryResponse = Object.freeze({
  payableBalanceUsdCents: 2468,
  earnedLast7dUsdCents: 2100,
  platformFeeLast7dUsdCents: 900,
  hostedSessionsLast7d: 2,
  activeAccountCount: 1,
})

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createSupplierRepository: vi.fn(),
    checkRedisFixedWindowRateLimit: vi.fn(async () => true),
    poolEnd,
  }
})

vi.mock('@/config/env', () => ({
  loadConfig: mocks.loadConfig,
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: mocks.createDatabasePool,
  withDatabaseClient: mocks.withDatabaseClient,
}))

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: mocks.createSupplierRepository,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET } from '../../app/api/suppliers/earnings/route'

function createSupplierRepositoryMock() {
  const repository = Object.freeze({
    getSupplierDashboardSummary: vi.fn(async () => summaryResponse),
  })

  mocks.createSupplierRepository.mockReturnValue(repository)
  return repository
}

describe('GET /api/suppliers/earnings', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns supplier earnings summary for a valid supplier session', async () => {
    const repository = createSupplierRepositoryMock()
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/earnings', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: summaryResponse })
    expect(repository.getSupplierDashboardSummary).toHaveBeenCalledWith(supplierUserId)
  })

  test('fails closed before database allocation without a supplier session', async () => {
    const request = new NextRequest('http://localhost/api/suppliers/earnings')

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthenticated' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects non-supplier sessions before database allocation', async () => {
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/earnings', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_role_required' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits supplier session reads before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/earnings', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^supplier-earnings:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when the rate limiter is unavailable', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis unavailable'))
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/earnings', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_suppliers_earnings_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('returns a safe unavailable error when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      getSupplierDashboardSummary: vi.fn(async () => {
        throw new Error('database credential sentinel')
      }),
    })
    mocks.createSupplierRepository.mockReturnValue(repository)
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/earnings', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_suppliers_earnings_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
