import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type BillingRepositoryMock = Readonly<{
  listBuyerTransactions: ReturnType<typeof vi.fn>
}>

type BuyerApiKeyRepositoryMock = Readonly<{
  findActiveForVerificationByPrefix: ReturnType<typeof vi.fn>
}>

const sessionSecret = 'a'.repeat(32)
const buyerUserId = '10000000-0000-4000-8000-000000000777'
const databaseClient = Object.freeze({
  query: vi.fn(),
}) as unknown as DatabaseClient

const transactionsResponse = Object.freeze({
  transactions: [
    Object.freeze({ id: '70000000-0000-4000-8000-000000000701', amountUsdCents: -17, balanceAfterUsdCents: 9983, reason: 'request_charge', gatewayRequestId: '90000000-0000-4000-8000-000000000701', createdAt: '2026-05-20T10:01:06.000Z' }),
    Object.freeze({ id: '70000000-0000-4000-8000-000000000702', amountUsdCents: 5000, balanceAfterUsdCents: 14983, reason: 'admin_topup', gatewayRequestId: null, createdAt: '2026-05-19T10:01:06.000Z' }),
  ],
  spentLast7dUsdCents: 17,
})

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test', redisUrl: 'redis://ignored-in-test' })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBillingRepository: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    verifyGatewayBuyerApiKey: vi.fn(),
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
  createBillingRepository: mocks.createBillingRepository,
}))

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/gateway/gateway-buyer-api-key-verifier', () => ({
  verifyGatewayBuyerApiKey: mocks.verifyGatewayBuyerApiKey,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET, resetBuyerTransactionsRateLimitStateForTests } from '../../app/api/buyer/transactions/route'

function createBillingRepositoryMock(): BillingRepositoryMock {
  const repository = Object.freeze({
    listBuyerTransactions: vi.fn(async () => transactionsResponse),
  })

  mocks.createBillingRepository.mockReturnValue(repository)
  return repository
}

function createBuyerApiKeyRepositoryMock(): BuyerApiKeyRepositoryMock {
  const repository = Object.freeze({
    findActiveForVerificationByPrefix: vi.fn(async () => Object.freeze({ buyerUserId, keyHash: 'stored-hash' })),
  })

  mocks.createBuyerApiKeyRepository.mockReturnValue(repository)
  mocks.verifyGatewayBuyerApiKey.mockResolvedValue(Object.freeze({ ok: true }))
  return repository
}

describe('GET /api/buyer/transactions', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    resetBuyerTransactionsRateLimitStateForTests()
    mocks.withDatabaseClient.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.verifyGatewayBuyerApiKey.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns transactions and spent summary for a valid buyer session cookie', async () => {
    const repository = createBillingRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Authorization, Cookie')
    expect(body).toEqual({ success: true, data: transactionsResponse })
    expect(repository.listBuyerTransactions).toHaveBeenCalledWith(buyerUserId)
  })

  test('returns transactions for a valid bearer buyer key', async () => {
    createBillingRepositoryMock()
    const buyerApiKeyRepository = createBuyerApiKeyRepositoryMock()
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { authorization: 'Bearer eak_abcdefgh123456' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.transactions).toHaveLength(2)
    expect(buyerApiKeyRepository.findActiveForVerificationByPrefix).toHaveBeenCalledWith('eak_abcdefgh')
    expect(mocks.verifyGatewayBuyerApiKey).toHaveBeenCalledWith({ presentedKey: 'eak_abcdefgh123456', storedHash: 'stored-hash' })
  })

  test('fails closed before database allocation without a buyer session or bearer key', async () => {
    const request = new NextRequest('http://localhost/api/buyer/transactions')

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits a buyer session before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^buyer-transactions:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits bearer attempts with the global token-present guard before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { authorization: 'Bearer eak_ratelimit123456' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: 'buyer-transactions:token-present:global',
      windowMs: 60_000,
      maxRequestsPerWindow: 600,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits a bearer key before database allocation', async () => {
    mocks.checkRedisFixedWindowRateLimit
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { authorization: 'Bearer eak_ratelimit123456' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenNthCalledWith(2, expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^buyer-transactions:token:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 20,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed when the Redis limiter is unavailable', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_transactions_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('returns a safe unavailable error when the repository read fails', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const repository = Object.freeze({
      listBuyerTransactions: vi.fn(async () => {
        throw new Error('database password leaked in driver error')
      }),
    })
    mocks.createBillingRepository.mockReturnValue(repository)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/transactions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    try {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_transactions_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
