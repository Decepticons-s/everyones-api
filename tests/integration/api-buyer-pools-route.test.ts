import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type SupplierRepositoryMock = Readonly<{
  listBuyerPoolAvailability: ReturnType<typeof vi.fn>
}>

type BuyerApiKeyRepositoryMock = Readonly<{
  findActiveForVerificationByPrefix: ReturnType<typeof vi.fn>
}>

const sessionSecret = 'a'.repeat(32)
const buyerUserId = '10000000-0000-4000-8000-000000000777'
const databaseClient = Object.freeze({
  query: vi.fn(),
}) as unknown as DatabaseClient

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() => Object.freeze({ databaseUrl: 'postgres://ignored-in-test' })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createSupplierRepository: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    verifyGatewayBuyerApiKey: vi.fn(),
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

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/gateway/gateway-buyer-api-key-verifier', () => ({
  verifyGatewayBuyerApiKey: mocks.verifyGatewayBuyerApiKey,
}))

import { GET, resetBuyerPoolsRateLimitStateForTests } from '../../app/api/buyer/pools/route'

function createSupplierRepositoryMock(): SupplierRepositoryMock {
  const repository = Object.freeze({
    listBuyerPoolAvailability: vi.fn(async () => [
      Object.freeze({ tier: 'plus', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
      Object.freeze({ tier: 'max', inputUsdCentsPer1k: 3, outputUsdCentsPer1k: 8, availableAccountCount: 0, status: 'idle' }),
    ]),
  })

  mocks.createSupplierRepository.mockReturnValue(repository)
  return repository
}

function createBuyerApiKeyRepositoryMock(): BuyerApiKeyRepositoryMock {
  const repository = Object.freeze({
    findActiveForVerificationByPrefix: vi.fn(async () => Object.freeze({ keyHash: 'stored-hash' })),
  })

  mocks.createBuyerApiKeyRepository.mockReturnValue(repository)
  mocks.verifyGatewayBuyerApiKey.mockResolvedValue(Object.freeze({ ok: true }))
  return repository
}

describe('GET /api/buyer/pools', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    resetBuyerPoolsRateLimitStateForTests()
    mocks.withDatabaseClient.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.verifyGatewayBuyerApiKey.mockReset()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns available pool tiers for a valid buyer session cookie', async () => {
    const repository = createSupplierRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pools', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      success: true,
      data: [
        { tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' },
        { tier: 'max', label: 'Max pool', inputUsdCentsPer1k: 3, outputUsdCentsPer1k: 8, availableAccountCount: 0, status: 'idle' },
      ],
    })
    expect(repository.listBuyerPoolAvailability).toHaveBeenCalledTimes(1)
  })

  test('returns available pool tiers for a valid bearer buyer key', async () => {
    createSupplierRepositoryMock()
    const buyerApiKeyRepository = createBuyerApiKeyRepositoryMock()
    const request = new NextRequest('http://localhost/api/buyer/pools', {
      headers: { authorization: 'Bearer eak_abcdefgh123456' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(2)
    expect(buyerApiKeyRepository.findActiveForVerificationByPrefix).toHaveBeenCalledWith('eak_abcdefgh')
    expect(mocks.verifyGatewayBuyerApiKey).toHaveBeenCalledWith({ presentedKey: 'eak_abcdefgh123456', storedHash: 'stored-hash' })
  })

  test('fails closed before database allocation when there is no buyer session or bearer key', async () => {
    const request = new NextRequest('http://localhost/api/buyer/pools')

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits repeated bearer attempts before database allocation', async () => {
    createSupplierRepositoryMock()
    createBuyerApiKeyRepositoryMock()

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await GET(new NextRequest('http://localhost/api/buyer/pools', {
        headers: { authorization: 'Bearer eak_ratelimit123456' },
      }))
      expect(response.status).toBe(200)
    }

    const response = await GET(new NextRequest('http://localhost/api/buyer/pools', {
      headers: { authorization: 'Bearer eak_ratelimit123456' },
    }))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
  })

  test('returns a safe unavailable error when the repository read fails', async () => {
    const repository = Object.freeze({
      listBuyerPoolAvailability: vi.fn(async () => {
        throw new Error('database password leaked in driver error')
      }),
    })
    mocks.createSupplierRepository.mockReturnValue(repository)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pools', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
  })
})
