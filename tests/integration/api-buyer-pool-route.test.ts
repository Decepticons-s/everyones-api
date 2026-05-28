import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type BuyerApiKeyRepositoryMock = Readonly<{
  findActiveForVerificationByPrefix: ReturnType<typeof vi.fn>
  findActiveByBuyerUserId: ReturnType<typeof vi.fn>
  updateSelectedTier: ReturnType<typeof vi.fn>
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

vi.mock('@/modules/gateway/gateway-buyer-api-key-verifier', () => ({
  verifyGatewayBuyerApiKey: mocks.verifyGatewayBuyerApiKey,
}))

import { POST } from '../../app/api/buyer/pool/route'

function createBuyerApiKeyRepositoryMock(): BuyerApiKeyRepositoryMock {
  const repository = Object.freeze({
    findActiveForVerificationByPrefix: vi.fn(),
    findActiveByBuyerUserId: vi.fn(async () => Object.freeze({ id: 'buyer-key-id', selectedTier: 'pro' })),
    updateSelectedTier: vi.fn(async () => undefined),
  })

  mocks.createBuyerApiKeyRepository.mockReturnValue(repository)
  return repository
}

describe('POST /api/buyer/pool', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.verifyGatewayBuyerApiKey.mockReset()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('updates the active buyer key tier for a valid buyer session cookie', async () => {
    const repository = createBuyerApiKeyRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        referer: 'http://localhost/dashboard',
      },
      body: JSON.stringify({ tier: 'max' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { selectedTier: 'max' } })
    expect(repository.findActiveByBuyerUserId).toHaveBeenCalledWith(buyerUserId)
    expect(repository.updateSelectedTier).toHaveBeenCalledWith('buyer-key-id', 'max')
    expect(repository.findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(mocks.verifyGatewayBuyerApiKey).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('accepts explicit same-origin buyer session tier selection', async () => {
    const repository = createBuyerApiKeyRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://attacker-controlled-host/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: JSON.stringify({ tier: 'pro' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { selectedTier: 'pro' } })
    expect(repository.updateSelectedTier).toHaveBeenCalledWith('buyer-key-id', 'pro')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns explicit key-required error for buyer session without an active API key', async () => {
    const repository = createBuyerApiKeyRepositoryMock()
    repository.findActiveByBuyerUserId.mockResolvedValue(null)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        referer: 'http://localhost/dashboard',
      },
      body: JSON.stringify({ tier: 'plus' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(body).toEqual({ success: false, data: null, error: 'buyer_api_key_required' })
    expect(repository.findActiveByBuyerUserId).toHaveBeenCalledWith(buyerUserId)
    expect(repository.updateSelectedTier).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('uses configured app origin for production buyer session tier selection', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_ORIGIN', 'https://app.example.com')
    const repository = createBuyerApiKeyRepositoryMock()
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://attacker-controlled-host/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        origin: 'https://app.example.com',
      },
      body: JSON.stringify({ tier: 'max' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { selectedTier: 'max' } })
    expect(repository.updateSelectedTier).toHaveBeenCalledWith('buyer-key-id', 'max')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('rejects localhost origin in production without a configured app origin', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: JSON.stringify({ tier: 'plus' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'origin_not_allowed' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects cross-origin buyer session tier selection before database allocation', async () => {
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret, buyerUserId)
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
        'content-type': 'application/json',
        origin: 'https://attacker.example',
      },
      body: JSON.stringify({ tier: 'plus' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'origin_not_allowed' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('updates the active buyer key tier for a valid bearer key', async () => {
    const repository = createBuyerApiKeyRepositoryMock()
    const bearerKey = 'eak_abcdefgh12345678'
    repository.findActiveForVerificationByPrefix.mockResolvedValue(Object.freeze({
      id: 'bearer-key-id',
      keyHash: 'stored-hash',
    }))
    mocks.verifyGatewayBuyerApiKey.mockResolvedValue(Object.freeze({ ok: true }))
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearerKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ tier: 'pro' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { selectedTier: 'pro' } })
    expect(repository.findActiveForVerificationByPrefix).toHaveBeenCalledWith('eak_abcdefgh')
    expect(mocks.verifyGatewayBuyerApiKey).toHaveBeenCalledWith(Object.freeze({
      presentedKey: bearerKey,
      storedHash: 'stored-hash',
    }))
    expect(repository.updateSelectedTier).toHaveBeenCalledWith('bearer-key-id', 'pro')
    expect(repository.findActiveByBuyerUserId).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('rejects bearer keys that fail verification', async () => {
    const repository = createBuyerApiKeyRepositoryMock()
    repository.findActiveForVerificationByPrefix.mockResolvedValue(Object.freeze({
      id: 'bearer-key-id',
      keyHash: 'stored-hash',
    }))
    mocks.verifyGatewayBuyerApiKey.mockResolvedValue(Object.freeze({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' }))
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_invalid12345678',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ tier: 'plus' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(repository.updateSelectedTier).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('fails closed before database allocation when no buyer session or bearer key is present', async () => {
    const request = new NextRequest('http://localhost/api/buyer/pool', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tier: 'plus' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })
})
