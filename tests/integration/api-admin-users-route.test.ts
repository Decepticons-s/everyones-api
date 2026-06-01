import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

type PoolShape = Readonly<{ end: () => Promise<void> }>

const adminUserId = '10000000-0000-4000-8000-000000000001'
const buyerUserId = '10000000-0000-4000-8000-000000000777'
const sessionSecret = 'a'.repeat(32)
const databaseClient = Object.freeze({ query: vi.fn() }) as unknown as DatabaseClient
const adminUsers = Object.freeze([
  Object.freeze({
    id: buyerUserId,
    email: 'buyer@example.com',
    displayName: 'Production Buyer',
    status: 'active',
    roles: Object.freeze(['buyer', 'supplier']),
    buyerWalletStatus: 'active',
    buyerWalletBalanceUsdCents: 12345,
    createdAt: '2026-06-01T10:00:00.000Z',
    lastLoginAt: null,
  }),
])

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    checkRedisFixedWindowRateLimit: vi.fn(async () => true),
    createAdminUserRepository: vi.fn(),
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

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

vi.mock('@/modules/admin/admin-user-repository', () => ({
  ADMIN_USER_LIST_LIMIT: 100,
  createAdminUserRepository: mocks.createAdminUserRepository,
}))

import { GET } from '../../app/api/admin/users/route'

function createAdminUsersRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[] = ['admin']): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, adminUserId)

  return new NextRequest('http://localhost/api/admin/users', {
    method: 'GET',
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
    },
  })
}

describe('GET /api/admin/users', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.createAdminUserRepository.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.createAdminUserRepository.mockReturnValue(Object.freeze({
      listRegisteredUsers: vi.fn(async () => adminUsers),
    }))
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns registered users with wallet status for an admin session', async () => {
    const response = await GET(createAdminUsersRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: adminUsers, meta: { limit: 100 } })
    expect(mocks.createAdminUserRepository).toHaveBeenCalledWith(databaseClient)
  })

  test('rejects non-admin sessions before database allocation', async () => {
    const response = await GET(createAdminUsersRequest(['buyer']))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'admin_role_required' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
  })

  test('fails closed when the admin users rate limiter is unavailable', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis-secret-sentinel'))

    const response = await GET(createAdminUsersRequest())
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })
})
