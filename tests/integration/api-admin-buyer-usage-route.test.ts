import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { AdminBuyerUsageView } from '@/modules/billing/billing-repository'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'f'.repeat(32)
const adminUserId = '10000000-0000-4000-8000-000000000951'
const databaseClient: DatabaseClient = Object.freeze({
  query: vi.fn(async () => Object.freeze({ rows: [] })),
})

const buyerUsage: readonly AdminBuyerUsageView[] = Object.freeze([
  Object.freeze({
    buyerUserId: '10000000-0000-4000-8000-000000000921',
    buyerDisplayName: 'Buyer One',
    keyId: '70000000-0000-4000-8000-000000000921',
    keyPrefix: 'eak_buyone01',
    keyName: 'Production app',
    keyStatus: 'active',
    selectedTier: 'pro',
    requestCount: 12,
    spentUsdCents: 345,
    lastRequestAt: '2026-05-20T12:00:00.000Z',
    lastUsedAt: '2026-05-20T12:01:00.000Z',
  }),
])

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<(connectionString: string) => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBillingRepository: vi.fn(),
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

vi.mock('@/modules/billing/billing-repository', () => ({
  ADMIN_BUYER_USAGE_LIMIT: 100,
  createBillingRepository: mocks.createBillingRepository,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET } from '../../app/api/admin/buyer-usage/route'

function createAdminRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[] = ['admin'], userId: string | null = adminUserId): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, userId)
  return new NextRequest('http://localhost/api/admin/buyer-usage', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
  })
}

function createBillingRepositoryMock() {
  const repository = Object.freeze({
    listAdminBuyerUsage: vi.fn(async () => buyerUsage),
  })
  mocks.createBillingRepository.mockReturnValue(repository)
  return repository
}

describe('GET /api/admin/buyer-usage', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns buyer usage for a valid admin session without secret material', async () => {
    const repository = createBillingRepositoryMock()

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: buyerUsage, meta: { limit: 100 } })
    expect(repository.listAdminBuyerUsage).toHaveBeenCalledWith()
    expect(JSON.stringify(body)).not.toContain('buyer@test.com')
    expect(JSON.stringify(body)).not.toContain('keyHash')
    expect(JSON.stringify(body)).not.toContain('plaintext')
  })

  test('rejects unauthenticated requests before database allocation', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/buyer-usage'))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthenticated' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects non-admin sessions before database allocation', async () => {
    const response = await GET(createAdminRequest(['buyer']))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'admin_role_required' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits admin usage reads before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^admin-buyer-usage:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      listAdminBuyerUsage: vi.fn(async () => {
        throw new Error('database credential sentinel')
      }),
    })
    mocks.createBillingRepository.mockReturnValue(repository)

    try {
      const response = await GET(createAdminRequest())
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_admin_buyer_usage_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
