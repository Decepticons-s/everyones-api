import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { AdminOverviewSummary } from '@/modules/admin/admin-overview-repository'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'e'.repeat(32)
const adminUserId = '10000000-0000-4000-8000-000000000951'
const databaseClient: DatabaseClient = Object.freeze({
  query: vi.fn(async () => Object.freeze({ rows: [] })),
})

const overviewSummary: AdminOverviewSummary = Object.freeze({
  activeSupplierAccounts: 3,
  healthySupplierAccounts: 2,
  degradedSupplierAccounts: 1,
  buyerWalletBalanceUsdCents: 12500,
  supplierPayableBalanceUsdCents: 7800,
  gatewayRequestsLast24h: 9,
  auditLogsLast24h: 4,
})

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<(connectionString: string) => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createAdminOverviewRepository: vi.fn(),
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

vi.mock('@/modules/admin/admin-overview-repository', () => ({
  createAdminOverviewRepository: mocks.createAdminOverviewRepository,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET } from '../../app/api/admin/overview/route'

function createAdminRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[] = ['admin'], userId: string | null = adminUserId): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, userId)
  return new NextRequest('http://localhost/api/admin/overview', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
  })
}

function createAdminOverviewRepositoryMock() {
  const repository = Object.freeze({
    getAdminOverviewSummary: vi.fn(async () => overviewSummary),
  })
  mocks.createAdminOverviewRepository.mockReturnValue(repository)
  return repository
}

describe('GET /api/admin/overview', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createAdminOverviewRepository.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns safe aggregate overview for a valid admin session', async () => {
    const repository = createAdminOverviewRepositoryMock()

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: overviewSummary })
    expect(repository.getAdminOverviewSummary).toHaveBeenCalledWith()
    expect(JSON.stringify(body)).not.toContain('secret@test.com')
    expect(JSON.stringify(body)).not.toContain('metadata')
    expect(JSON.stringify(body)).not.toContain('kms://')
  })

  test('rejects unauthenticated requests before database allocation', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/overview'))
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

  test('rate limits admin overview reads before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^admin-overview:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when overview rate limiting is unavailable before database allocation', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis credential sentinel'))

    try {
      const response = await GET(createAdminRequest())
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_admin_overview_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('fails closed when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      getAdminOverviewSummary: vi.fn(async () => {
        throw new Error('database credential sentinel')
      }),
    })
    mocks.createAdminOverviewRepository.mockReturnValue(repository)

    try {
      const response = await GET(createAdminRequest())
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_admin_overview_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
