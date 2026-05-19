import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type BuyerApiKeyRepositoryMock = Readonly<{
  findActiveForVerificationByPrefix: ReturnType<typeof vi.fn>
  findActiveByBuyerUserId: ReturnType<typeof vi.fn>
}>

type BillingRepositoryMock = Readonly<{
  getBuyerBalanceUsdCents: ReturnType<typeof vi.fn>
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
    createBuyerApiKeyRepository: vi.fn(),
    createBillingRepository: vi.fn(),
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

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/billing/billing-repository', () => ({
  createBillingRepository: mocks.createBillingRepository,
}))

vi.mock('@/modules/gateway/gateway-buyer-api-key-verifier', () => ({
  verifyGatewayBuyerApiKey: mocks.verifyGatewayBuyerApiKey,
}))

import { GET } from '../../app/api/buyer/wallet/route'

function createRepositoryMocks(selectedTier: string, balanceUsdCents: number): Readonly<{
  buyerApiKeyRepository: BuyerApiKeyRepositoryMock
  billingRepository: BillingRepositoryMock
}> {
  const buyerApiKeyRepository = Object.freeze({
    findActiveForVerificationByPrefix: vi.fn(),
    findActiveByBuyerUserId: vi.fn(async () => Object.freeze({ selectedTier })),
  })
  const billingRepository = Object.freeze({
    getBuyerBalanceUsdCents: vi.fn(async () => balanceUsdCents),
  })

  mocks.createBuyerApiKeyRepository.mockReturnValue(buyerApiKeyRepository)
  mocks.createBillingRepository.mockReturnValue(billingRepository)

  return Object.freeze({ buyerApiKeyRepository, billingRepository })
}

describe('GET /api/buyer/wallet', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.verifyGatewayBuyerApiKey.mockReset()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns wallet data for a valid buyer session cookie without requiring an API key', async () => {
    const repositories = createRepositoryMocks('pro', 12345)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/wallet', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { balanceUsdCents: 12345, selectedTier: 'pro' } })
    expect(repositories.billingRepository.getBuyerBalanceUsdCents).toHaveBeenCalledWith(buyerUserId)
    expect(repositories.buyerApiKeyRepository.findActiveByBuyerUserId).toHaveBeenCalledWith(buyerUserId)
    expect(repositories.buyerApiKeyRepository.findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(mocks.verifyGatewayBuyerApiKey).not.toHaveBeenCalled()
  })

  test('fails closed when a buyer session has no user id', async () => {
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret)
    const request = new NextRequest('http://localhost/api/buyer/wallet', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })
})
