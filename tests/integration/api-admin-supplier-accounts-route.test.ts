import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'
import type { SupplierAccountView } from '@/modules/suppliers/supplier-types'

const sessionSecret = 'd'.repeat(32)
const adminUserId = '10000000-0000-4000-8000-000000000901'
const databaseClient: DatabaseClient = Object.freeze({
  query: vi.fn(async () => Object.freeze({ rows: [] })),
})

const accountViews: readonly SupplierAccountView[] = Object.freeze([
  Object.freeze({
    id: '20000000-0000-4000-8000-000000000901',
    supplierUserId: '10000000-0000-4000-8000-000000000921',
    provider: 'openai',
    planTier: 'plus',
    accountLabel: 'Mira Plus',
    connectorType: 'cliproxy_sidecar',
    status: 'active',
    healthState: 'healthy',
    lastHealthCheckAt: '2026-05-20T10:00:00.000Z',
    lastTokenRefreshAt: '2026-05-20T09:59:00.000Z',
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: 123,
    createdAt: '2026-05-19T10:00:00.000Z',
    updatedAt: '2026-05-20T10:00:00.000Z',
    disabledAt: null,
  }),
])

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<(connectionString: string) => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createSupplierRepository: vi.fn(),
    toSupplierAccountView: vi.fn((account: SupplierAccountView) => account),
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

vi.mock('@/modules/suppliers/supplier-service', () => ({
  toSupplierAccountView: mocks.toSupplierAccountView,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET } from '../../app/api/admin/supplier-accounts/route'

function createAdminRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[] = ['admin'], userId: string | null = adminUserId): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, userId)
  return new NextRequest('http://localhost/api/admin/supplier-accounts', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
  })
}

function createSupplierRepositoryMock() {
  const repository = Object.freeze({
    listAdminSupplierAccounts: vi.fn(async () => accountViews),
  })
  mocks.createSupplierRepository.mockReturnValue(repository)
  return repository
}

describe('GET /api/admin/supplier-accounts', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.toSupplierAccountView.mockClear()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns safe supplier account views for a valid admin session', async () => {
    const repository = createSupplierRepositoryMock()

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: accountViews })
    expect(repository.listAdminSupplierAccounts).toHaveBeenCalledWith()
    expect(JSON.stringify(body)).not.toContain('encryptedCredentialRef')
    expect(JSON.stringify(body)).not.toContain('connectorAccountRef')
  })

  test('rejects unauthenticated requests before database allocation', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/supplier-accounts'))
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

  test('rate limits admin supplier account reads before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^admin-supplier-accounts:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      listAdminSupplierAccounts: vi.fn(async () => {
        throw new Error('database credential sentinel')
      }),
    })
    mocks.createSupplierRepository.mockReturnValue(repository)

    try {
      const response = await GET(createAdminRequest())
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_admin_supplier_accounts_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
