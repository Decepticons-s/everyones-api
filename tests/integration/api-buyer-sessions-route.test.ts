import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type BuyerSessionRepositoryMock = Readonly<{
  listRecentBuyerSessions: ReturnType<typeof vi.fn>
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
    createBuyerSessionRepository: vi.fn(),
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

vi.mock('@/modules/buyer-sessions/buyer-session-repository', () => ({
  createBuyerSessionRepository: mocks.createBuyerSessionRepository,
}))

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/gateway/gateway-buyer-api-key-verifier', () => ({
  verifyGatewayBuyerApiKey: mocks.verifyGatewayBuyerApiKey,
}))

import { GET, resetBuyerSessionsRateLimitStateForTests } from '../../app/api/buyer/sessions/route'

function createBuyerSessionRepositoryMock(): BuyerSessionRepositoryMock {
  const repository = Object.freeze({
    listRecentBuyerSessions: vi.fn(async () => [
      Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
      Object.freeze({ id: '90000000-0000-4000-8000-000000000702', status: 'failed', account: 'Max pool', tokens: 0, costUsdCents: 0, durationSeconds: 4 }),
    ]),
  })

  mocks.createBuyerSessionRepository.mockReturnValue(repository)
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

describe('GET /api/buyer/sessions', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    resetBuyerSessionsRateLimitStateForTests()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerSessionRepository.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.verifyGatewayBuyerApiKey.mockReset()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns recent sessions for a valid buyer session cookie', async () => {
    const repository = createBuyerSessionRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      success: true,
      data: [
        { id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 },
        { id: '90000000-0000-4000-8000-000000000702', status: 'failed', account: 'Max pool', tokens: 0, costUsdCents: 0, durationSeconds: 4 },
      ],
    })
    expect(repository.listRecentBuyerSessions).toHaveBeenCalledWith(buyerUserId)
  })

  test('returns recent sessions for a valid bearer buyer key', async () => {
    createBuyerSessionRepositoryMock()
    const buyerApiKeyRepository = createBuyerApiKeyRepositoryMock()
    const request = new NextRequest('http://localhost/api/buyer/sessions', {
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

  test('fails closed before database allocation without a buyer session or bearer key', async () => {
    const request = new NextRequest('http://localhost/api/buyer/sessions')

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits repeated session reads before database allocation', async () => {
    createBuyerSessionRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await GET(new NextRequest('http://localhost/api/buyer/sessions', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      }))
      expect(response.status).toBe(200)
    }

    const response = await GET(new NextRequest('http://localhost/api/buyer/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    }))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
  })

  test('rate limits repeated bearer attempts before database allocation', async () => {
    createBuyerSessionRepositoryMock()
    createBuyerApiKeyRepositoryMock()

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await GET(new NextRequest('http://localhost/api/buyer/sessions', {
        headers: { authorization: 'Bearer eak_ratelimit123456' },
      }))
      expect(response.status).toBe(200)
    }

    const response = await GET(new NextRequest('http://localhost/api/buyer/sessions', {
      headers: { authorization: 'Bearer eak_ratelimit123456' },
    }))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
  })

  test('returns a safe unavailable error when the repository read fails', async () => {
    const repository = Object.freeze({
      listRecentBuyerSessions: vi.fn(async () => {
        throw new Error('database password leaked in driver error')
      }),
    })
    mocks.createBuyerSessionRepository.mockReturnValue(repository)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/sessions', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
  })
})
