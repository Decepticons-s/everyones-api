import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { AppConfig } from '@/config/env'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

type PoolShape = Readonly<{ end: () => Promise<void> }>
type BuyerApiKeyView = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  name: string | null
  status: 'active' | 'revoked' | 'disabled'
  selectedTier: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}>

type BuyerApiKeyRepositoryMock = Readonly<{
  listByBuyerUserId: ReturnType<typeof vi.fn>
  createBuyerApiKey: ReturnType<typeof vi.fn>
  revokeForBuyer: ReturnType<typeof vi.fn>
}>

const sessionSecret = 'b'.repeat(32)
const buyerUserId = '10000000-0000-4000-8000-000000000777'
const databaseClient = Object.freeze({ query: vi.fn() }) as unknown as DatabaseClient
const existingKey: BuyerApiKeyView = Object.freeze({
  id: '70000000-0000-4000-8000-000000000701',
  buyerUserId,
  keyPrefix: 'eak_existing',
  name: 'Production app',
  status: 'active',
  selectedTier: 'plus',
  createdAt: '2026-05-20T10:00:00.000Z',
  lastUsedAt: '2026-05-20T12:00:00.000Z',
  revokedAt: null,
})

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn<() => AppConfig>(() => Object.freeze({
      databaseUrl: 'postgres://ignored-in-test',
      redisUrl: 'redis://ignored-in-test',
      authSessionSecret: 'b'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: null,
    })),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    createBuyerApiKeyMaterial: vi.fn(async () => Object.freeze({
      plaintextKey: 'eak_generatedPlaintextKeyForBuyer',
      prefix: 'eak_generat',
      hash: 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltEEEEEEEEEEEEEEEEEEEEEE$hasheeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    })),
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

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/buyer-keys/buyer-api-key-primitives', () => ({
  createBuyerApiKeyMaterial: mocks.createBuyerApiKeyMaterial,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { GET, POST } from '../../app/api/buyer/api-keys/route'
import { POST as POST_REVOKE } from '../../app/api/buyer/api-keys/revoke/route'

function createRepositoryMock(): BuyerApiKeyRepositoryMock {
  const repository = Object.freeze({
    listByBuyerUserId: vi.fn(async () => [existingKey]),
    createBuyerApiKey: vi.fn(async (input: { id: string; name: string | null }) => Object.freeze({
      ...existingKey,
      id: input.id,
      keyPrefix: 'eak_generat',
      name: input.name,
      createdAt: '2026-05-21T10:00:00.000Z',
      lastUsedAt: null,
    })),
    revokeForBuyer: vi.fn(async () => true),
  })
  mocks.createBuyerApiKeyRepository.mockReturnValue(repository)
  return repository
}

type TestRequestInit = Readonly<{ method?: string; headers?: HeadersInit; body?: BodyInit | null }>

function createBuyerRequest(url: string, init: TestRequestInit = {}, roles: readonly ('buyer' | 'supplier' | 'admin')[] = ['buyer'], userId: string | null = buyerUserId): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, userId)
  const headers = new Headers(init.headers)
  headers.set('cookie', `${SESSION_COOKIE_NAME}=${cookieValue}`)
  return new NextRequest(url, { ...init, headers })
}

describe('/api/buyer/api-keys', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.poolEnd.mockClear()
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createBuyerApiKeyMaterial.mockClear()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('lists the signed-in buyer keys without secret material', async () => {
    const repository = createRepositoryMock()

    const response = await GET(createBuyerRequest('http://localhost/api/buyer/api-keys'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({ success: true, data: { keys: [existingKey] } })
    expect(repository.listByBuyerUserId).toHaveBeenCalledWith(buyerUserId)
    expect(JSON.stringify(body)).not.toContain('keyHash')
    expect(JSON.stringify(body)).not.toContain('plaintext')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('creates a buyer key and returns the plaintext key only in the creation response', async () => {
    const repository = createRepositoryMock()
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ name: '  Production app  ' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(body).toEqual({
      success: true,
      data: {
        key: expect.objectContaining({ keyPrefix: 'eak_generat', name: 'Production app', status: 'active' }),
        plaintextKey: 'eak_generatedPlaintextKeyForBuyer',
      },
    })
    expect(repository.createBuyerApiKey).toHaveBeenCalledWith(expect.objectContaining({
      buyerUserId,
      keyPrefix: 'eak_generat',
      keyHash: expect.stringMatching(/^scrypt\$v1\$/),
      status: 'active',
      name: 'Production app',
    }))
    expect(JSON.stringify(body.data.key)).not.toContain('keyHash')
  })

  test('creates a buyer key when a trusted tunnel forwards the public origin', async () => {
    vi.stubEnv('BUYER_API_KEY_TRUSTED_ORIGINS', 'https://buyer-demo.trycloudflare.com')
    const repository = createRepositoryMock()
    const request = createBuyerRequest('https://localhost:3001/api/buyer/api-keys', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://buyer-demo.trycloudflare.com',
        'x-forwarded-host': 'buyer-demo.trycloudflare.com',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ name: 'Tunnel app' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(body).toEqual({
      success: true,
      data: {
        key: expect.objectContaining({ keyPrefix: 'eak_generat', name: 'Tunnel app', status: 'active' }),
        plaintextKey: 'eak_generatedPlaintextKeyForBuyer',
      },
    })
    expect(repository.createBuyerApiKey).toHaveBeenCalledWith(expect.objectContaining({ buyerUserId, name: 'Tunnel app' }))
  })

  test('rejects oversized key names before database allocation', async () => {
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ name: 'x'.repeat(81) }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_key_name' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects untrusted forwarded origins before database allocation', async () => {
    const request = createBuyerRequest('https://localhost:3001/api/buyer/api-keys', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://attacker.example',
        'x-forwarded-host': 'attacker.example',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ name: 'Spoofed tunnel app' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'origin_not_allowed' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects cross-origin key creation before database allocation', async () => {
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'Production app' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'origin_not_allowed' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects unauthenticated key lists before database allocation', async () => {
    const response = await GET(new NextRequest('http://localhost/api/buyer/api-keys'))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits key lists before database allocation', async () => {
    createRepositoryMock()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)

    const response = await GET(createBuyerRequest('http://localhost/api/buyer/api-keys'))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^buyer-api-keys:read:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 30,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits key creation before database allocation', async () => {
    createRepositoryMock()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ name: 'Production app' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^buyer-api-keys:write:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 10,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createBuyerApiKeyMaterial).not.toHaveBeenCalled()
  })

  test('allows development key creation when the rate limiter dependency is unavailable', async () => {
    const repository = createRepositoryMock()
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.loadConfig.mockReturnValueOnce(Object.freeze({
      databaseUrl: 'postgres://ignored-in-test',
      redisUrl: 'redis://ignored-in-test',
      authSessionSecret: sessionSecret,
      nodeEnv: 'development',
      cliproxySidecar: null,
    }))
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ name: 'Production app' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(201)
      expect(body).toEqual({
        success: true,
        data: {
          key: expect.objectContaining({ keyPrefix: 'eak_generat', name: 'Production app', status: 'active' }),
          plaintextKey: 'eak_generatedPlaintextKeyForBuyer',
        },
      })
      expect(repository.createBuyerApiKey).toHaveBeenCalledWith(expect.objectContaining({ buyerUserId, name: 'Production app' }))
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_api_keys_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('allows development key lists when the rate limiter dependency is unavailable', async () => {
    const repository = createRepositoryMock()
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.loadConfig.mockReturnValueOnce(Object.freeze({
      databaseUrl: 'postgres://ignored-in-test',
      redisUrl: 'redis://ignored-in-test',
      authSessionSecret: sessionSecret,
      nodeEnv: 'development',
      cliproxySidecar: null,
    }))
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))

    try {
      const response = await GET(createBuyerRequest('http://localhost/api/buyer/api-keys'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({ success: true, data: { keys: [existingKey] } })
      expect(repository.listByBuyerUserId).toHaveBeenCalledWith(buyerUserId)
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_api_keys_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('fails closed when the key management rate limiter is unavailable', async () => {
    createRepositoryMock()
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))

    try {
      const response = await GET(createBuyerRequest('http://localhost/api/buyer/api-keys'))
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_api_keys_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('revokes the signed-in buyer own key', async () => {
    const repository = createRepositoryMock()
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ keyId: existingKey.id }),
    })

    const response = await POST_REVOKE(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { revoked: true } })
    expect(repository.revokeForBuyer).toHaveBeenCalledWith(Object.freeze({ buyerUserId, keyId: existingKey.id }))
  })

  test('revokes a buyer key when a trusted tunnel forwards the public origin', async () => {
    vi.stubEnv('BUYER_API_KEY_TRUSTED_ORIGINS', 'https://buyer-demo.trycloudflare.com')
    const repository = createRepositoryMock()
    const request = createBuyerRequest('https://localhost:3001/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://buyer-demo.trycloudflare.com',
        'x-forwarded-host': 'buyer-demo.trycloudflare.com',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ keyId: existingKey.id }),
    })

    const response = await POST_REVOKE(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { revoked: true } })
    expect(repository.revokeForBuyer).toHaveBeenCalledWith(Object.freeze({ buyerUserId, keyId: existingKey.id }))
  })

  test('rate limits key revocation before database allocation', async () => {
    createRepositoryMock()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ keyId: existingKey.id }),
    })

    const response = await POST_REVOKE(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(expect.objectContaining({
      redisUrl: 'redis://ignored-in-test',
      key: expect.stringMatching(/^buyer-api-keys:write:session:/),
      windowMs: 60_000,
      maxRequestsPerWindow: 10,
    }))
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('allows development key revocation when the rate limiter dependency is unavailable', async () => {
    const repository = createRepositoryMock()
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.loadConfig.mockReturnValueOnce(Object.freeze({
      databaseUrl: 'postgres://ignored-in-test',
      redisUrl: 'redis://ignored-in-test',
      authSessionSecret: sessionSecret,
      nodeEnv: 'development',
      cliproxySidecar: null,
    }))
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ keyId: existingKey.id }),
    })

    try {
      const response = await POST_REVOKE(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({ success: true, data: { revoked: true } })
      expect(repository.revokeForBuyer).toHaveBeenCalledWith(Object.freeze({ buyerUserId, keyId: existingKey.id }))
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_api_keys_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('fails closed when the key revocation rate limiter is unavailable', async () => {
    createRepositoryMock()
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error('redis offline'))
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ keyId: existingKey.id }),
    })

    try {
      const response = await POST_REVOKE(request)
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_buyer_api_keys_rate_limiter_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('returns not found when revoking a key not owned by the buyer', async () => {
    const repository = createRepositoryMock()
    repository.revokeForBuyer.mockResolvedValueOnce(false)
    const request = createBuyerRequest('http://localhost/api/buyer/api-keys/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ keyId: '70000000-0000-4000-8000-000000000799' }),
    })

    const response = await POST_REVOKE(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ success: false, data: null, error: 'key_not_found' })
  })
})
