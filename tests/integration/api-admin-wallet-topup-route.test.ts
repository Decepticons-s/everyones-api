import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type BillingRepositoryMock = Readonly<{
  adminTopUp: ReturnType<typeof vi.fn>
}>

const buyerUserId = '10000000-0000-4000-8000-000000000777'
const adminUserId = '10000000-0000-4000-8000-000000000001'
const sessionSecret = 'a'.repeat(32)
const databaseClient = Object.freeze({ query: vi.fn() }) as unknown as DatabaseClient

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test' })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBillingRepository: vi.fn(),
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
  createBillingRepository: mocks.createBillingRepository,
}))

import { POST, resetAdminWalletTopUpRateLimitStateForTests } from '../../app/api/admin/wallets/topup/route'

function createBillingRepositoryMock(): BillingRepositoryMock {
  const billingRepository = Object.freeze({
    adminTopUp: vi.fn(async () => 15000),
  })
  mocks.createBillingRepository.mockReturnValue(billingRepository)
  return billingRepository
}

function createTopUpRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[], amountUsdCents = 5000): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, adminUserId)

  return new NextRequest('http://localhost/api/admin/wallets/topup', {
    method: 'POST',
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ buyerUserId, amountUsdCents }),
  })
}

function createUnauthenticatedTopUpRequest(amountUsdCents = 5000): NextRequest {
  return new NextRequest('http://localhost/api/admin/wallets/topup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({ buyerUserId, amountUsdCents }),
  })
}

describe('POST /api/admin/wallets/topup', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
    resetAdminWalletTopUpRateLimitStateForTests()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('rate limits repeated unauthorized attempts before database allocation', async () => {
    for (let index = 0; index < 3; index += 1) {
      const response = await POST(createUnauthenticatedTopUpRequest())
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthenticated' })
    }

    const limitedResponse = await POST(createUnauthenticatedTopUpRequest())
    const limitedBody = await limitedResponse.json()

    expect(limitedResponse.status).toBe(429)
    expect(limitedBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
  })

  test('rate limits repeated authorized top-up attempts by admin session', async () => {
    const billingRepository = createBillingRepositoryMock()

    for (let index = 0; index < 30; index += 1) {
      const response = await POST(createTopUpRequest(['admin']))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({ success: true, data: { balanceUsdCents: 15000 } })
    }

    const limitedResponse = await POST(createTopUpRequest(['admin']))
    const limitedBody = await limitedResponse.json()

    expect(limitedResponse.status).toBe(429)
    expect(limitedBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(billingRepository.adminTopUp).toHaveBeenCalledTimes(30)
  })
})
