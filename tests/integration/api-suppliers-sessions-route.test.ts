import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'c'.repeat(32)
const supplierUserId = '10000000-0000-4000-8000-000000000921'
const databaseClient: DatabaseClient = Object.freeze({
  query: vi.fn(async () => Object.freeze({ rows: [] })),
})
const sessionsResponse = Object.freeze([
  Object.freeze({ id: '90000000-0000-4000-8000-000000000921', status: 'complete', buyer: 'Mira Sato', tokens: 3300, earnedUsdCents: 12, durationSeconds: 65 }),
  Object.freeze({ id: '90000000-0000-4000-8000-000000000922', status: 'failed', buyer: 'Other Buyer', tokens: 0, earnedUsdCents: 0, durationSeconds: 4 }),
])

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<(connectionString: string) => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createSupplierSessionRepository: vi.fn(),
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

vi.mock('@/modules/supplier-sessions/supplier-session-repository', () => ({
  createSupplierSessionRepository: mocks.createSupplierSessionRepository,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET } from '../../app/api/suppliers/sessions/route'

function createSupplierSessionRepositoryMock() {
  const repository = Object.freeze({
    listRecentSupplierSessions: vi.fn(async () => sessionsResponse),
  })

  mocks.createSupplierSessionRepository.mockReturnValue(repository)
  return repository
}

describe('GET /api/suppliers/sessions', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createSupplierSessionRepository.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns recent sessions for a valid supplier session', async () => {
    const repository = createSupplierSessionRepositoryMock()
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: sessionsResponse })
    expect(repository.listRecentSupplierSessions).toHaveBeenCalledWith(supplierUserId)
  })

  test('fails closed before database allocation without a supplier session', async () => {
    const request = new NextRequest('http://localhost/api/suppliers/sessions')

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthenticated' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects non-supplier sessions before database allocation', async () => {
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/sessions', {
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
    const request = new NextRequest('http://localhost/api/suppliers/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^supplier-sessions:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when the rate limiter is unavailable', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis unavailable'))
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_suppliers_sessions_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('returns a safe unavailable error when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      listRecentSupplierSessions: vi.fn(async () => {
        throw new Error('database credential sentinel')
      }),
    })
    mocks.createSupplierSessionRepository.mockReturnValue(repository)
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
    const request = new NextRequest('http://localhost/api/suppliers/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_suppliers_sessions_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
