import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)

  return {
    loadConfig: vi.fn(),
    createDatabasePool: vi.fn(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    createGatewayBuyerKeyDbAuthService: vi.fn(),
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

vi.mock('@/modules/gateway/gateway-buyer-key-db-auth-service', () => ({
  createGatewayBuyerKeyDbAuthService: mocks.createGatewayBuyerKeyDbAuthService,
}))

import {
  POST,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsGatewayHandlerForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
} from '../../app/api/v1/chat/completions/route'

describe('api v1 chat completions route', () => {
  beforeEach(() => {
    mocks.loadConfig.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createGatewayBuyerKeyDbAuthService.mockReset()
    mocks.poolEnd.mockClear()

    resetV1ChatCompletionsRouteStateForTests()

    mocks.loadConfig.mockReturnValue(
      Object.freeze({
        databaseUrl: 'postgres://test',
        redisUrl: 'redis://test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'test',
        cliproxySidecar: null,
      }),
    )

    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    mocks.createBuyerApiKeyRepository.mockReturnValue(Object.freeze({ findActiveForVerificationByPrefix: vi.fn() }))
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () => Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })),
      }),
    )
  })

  test('returns 401 for missing Authorization and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 401 for malformed Authorization and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Token abc',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 400 for invalid JSON and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: '{',
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 400 for missing messages and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 401 on auth rejection and closes pool', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 when resolver unavailable and closes pool', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('invokes injected gateway handler once with expected inputs and returns success', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
      }),
    )

    const injectedGatewayHandler = vi.fn(async (input: unknown) => {
      return Object.freeze({
        success: true,
        data: input,
        error: null,
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const rawBody = Object.freeze({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify(rawBody),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    expect(injectedGatewayHandler).toHaveBeenCalledTimes(1)
    expect(injectedGatewayHandler).toHaveBeenCalledWith(
      Object.freeze({
        rawBody,
        presentedKey: 'eak_valid',
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
      }),
    )
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns sanitized 503 when gateway handler throws and closes pool', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
      }),
    )

    setV1ChatCompletionsGatewayHandlerForTests(async () => {
      throw new Error('sensitive failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns sanitized 503 when loadConfig throws and does not allocate pool', async () => {
    mocks.loadConfig.mockImplementation(() => {
      throw new Error('sensitive config failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.poolEnd).not.toHaveBeenCalled()
  })

  test('returns sanitized 503 when pool creation throws and does not call pool.end', async () => {
    mocks.createDatabasePool.mockImplementation(() => {
      throw new Error('sensitive pool failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).not.toHaveBeenCalled()
  })

  test('returns sanitized 503 when withDatabaseClient throws and closes pool', async () => {
    mocks.withDatabaseClient.mockImplementation(async () => {
      throw new Error('sensitive db bootstrap failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns sanitized 503 when pool.end throws after DB-backed path', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: false,
            errorCode: 'gateway_buyer_key_auth_rejected',
          }),
        ),
      }),
    )
    mocks.poolEnd.mockRejectedValueOnce(new Error('sensitive pool close failure eak_valid'))

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 for malformed supplier route result and does not call gateway handler', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: '   ',
        supplierAccountId: 'supplier-account-id',
      }),
    )

    const injectedGatewayHandler = vi.fn(async () => Object.freeze({ success: true, data: null, error: null }))
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 when resolver throws and closes pool', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () => {
      throw new Error('sensitive resolver failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('test hooks throw outside NODE_ENV=test and do not mutate state', async () => {
    const mutableEnv = process.env as Record<string, string | undefined>
    const originalNodeEnv = mutableEnv.NODE_ENV

    try {
      mutableEnv.NODE_ENV = 'production'

      const resolver = vi.fn(async () =>
        Object.freeze({
          supplierUserId: 'mutated-supplier-user-id',
          supplierAccountId: 'mutated-supplier-account-id',
        }),
      )
      const handler = vi.fn(async () => Object.freeze({ success: true, data: null, error: null }))

      expect(() => setV1ChatCompletionsSupplierRouteResolverForTests(resolver)).toThrow()
      expect(() => setV1ChatCompletionsGatewayHandlerForTests(handler)).toThrow()
      expect(() => resetV1ChatCompletionsRouteStateForTests()).toThrow()

      mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
        Object.freeze({
          authenticate: vi.fn(async () =>
            Object.freeze({
              ok: true,
              model: 'gpt-4.1',
              buyerApiKeyId: 'buyer-key-id',
              buyerUserId: 'buyer-user-id',
            }),
          ),
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(resolver).not.toHaveBeenCalled()
      expect(handler).not.toHaveBeenCalled()
    } finally {
      mutableEnv.NODE_ENV = originalNodeEnv
    }
  })
})
