import { NextRequest } from 'next/server'
import type { DatabaseClient } from '@/modules/database/postgres'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
  ACCEPTED_BEARER_AUTHORIZATION_HEADERS,
  REJECTED_BEARER_AUTHORIZATION_HEADERS,
  materializeBearerAuthorizationHeader,
} from './fixtures/auth-header-bearer-corpus'

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)

  return {
    loadConfig: vi.fn(),
    createDatabasePool: vi.fn(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    createGatewayBuyerKeyDbAuthService: vi.fn(),
    createStructuredLog: vi.fn<(input: { event: string }) => string>(() => 'structured-log'),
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

vi.mock('@/modules/observability/logger', () => ({
  createStructuredLog: mocks.createStructuredLog,
}))

import {
  GET,
  resetApiV1ModelsRouteRateLimiterForTests,
  setApiV1ModelsLimiterFailureInjectionMessageForTests,
  setApiV1ModelsLimiterFailureInjectionStageForTests,
  setApiV1ModelsSuccessObserverForTests,
} from '../../app/api/v1/models/route'

describe('api v1 models route', () => {
  beforeEach(() => {
    resetApiV1ModelsRouteRateLimiterForTests()
    mocks.loadConfig.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createGatewayBuyerKeyDbAuthService.mockReset()
    mocks.createStructuredLog.mockReset()
    mocks.poolEnd.mockClear()

    mocks.loadConfig.mockReturnValue(
      Object.freeze({
        databaseUrl: 'postgres://test',
        redisUrl: 'redis://test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'test',
        cliproxySidecar: null,
      }),
    )

    mocks.withDatabaseClient.mockImplementation(async (_pool: object, callback: (client: DatabaseClient) => Promise<unknown>) => {
      const databaseClient: DatabaseClient = Object.freeze({
        query: vi.fn(async () => Object.freeze({ rows: [] })),
      })

      return await callback(databaseClient)
    })

    mocks.createBuyerApiKeyRepository.mockReturnValue(Object.freeze({ findActiveForVerificationByPrefix: vi.fn() }))

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () => Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })),
      }),
    )

    mocks.createStructuredLog.mockReturnValue('structured-log')
  })

  test('returns 401 for missing Authorization and does not allocate DB or invoke success observer', async () => {
    let observerCallCount = 0
    setApiV1ModelsSuccessObserverForTests(async () => {
      observerCallCount += 1
    })

    const request = new NextRequest('http://localhost/api/v1/models', { method: 'GET' })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(observerCallCount).toBe(0)
  })

  test('returns 401 for malformed Authorization and does not allocate DB or invoke success observer', async () => {
    let observerCallCount = 0
    setApiV1ModelsSuccessObserverForTests(async () => {
      observerCallCount += 1
    })

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Token abc' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(observerCallCount).toBe(0)
  })

  test('returns 400 invalid_request for explicitly incompatible Accept and does not allocate DB or invoke success observer', async () => {
    const observer = vi.fn(async () => undefined)
    setApiV1ModelsSuccessObserverForTests(observer)

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: {
        authorization: 'Bearer eak_accept_incompatible',
        accept: 'application/xml',
      },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('content-type')).not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(observer).not.toHaveBeenCalled()
  })

  test('treats missing, wildcard, JSON, and application subtype wildcard Accept values as compatible', async () => {
    const authenticate = vi.fn(async ({ presentedKey, model }: { presentedKey: string; model: string }) => {
      if (presentedKey !== 'eak_accept_compatible' || model !== 'gpt-5.4') {
        return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
      }

      return Object.freeze({
        ok: true,
        model: 'gpt-5.4',
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const requests = [
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible' },
      }),
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible', accept: '*/*' },
      }),
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible', accept: 'application/json; charset=utf-8' },
      }),
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible', accept: 'application/json;q=0.5' },
      }),
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible', accept: 'application/*' },
      }),
      new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_accept_compatible', accept: 'application/*;q=0.7;version=1' },
      }),
    ]

    for (const request of requests) {
      const response = await GET(request)
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
      })
    }
  })

  test('fails closed when Accept gives application wildcard q=0 and higher-priority incompatible type', async () => {
    const observer = vi.fn(async () => undefined)
    setApiV1ModelsSuccessObserverForTests(observer)

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: {
        authorization: 'Bearer eak_accept_q_zero',
        accept: 'application/*;q=0, application/xml;q=1',
      },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('content-type')).not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(observer).not.toHaveBeenCalled()
  })

  test('treats malformed or invalid json q values as not compatible', async () => {
    const observer = vi.fn(async () => undefined)
    setApiV1ModelsSuccessObserverForTests(observer)

    const incompatibleAcceptValues = [
      'application/json;q=0.5abc',
      'application/json;q=0.1234',
      'application/json;q=1.0000',
    ]

    for (const acceptValue of incompatibleAcceptValues) {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: {
          authorization: 'Bearer eak_accept_bad_q',
          accept: acceptValue,
        },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    }

    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(observer).not.toHaveBeenCalled()
  })

  test('returns 429 when anonymous limiter dependency throws without leaking sentinel or allocating DB', async () => {
    const thrownSecretSentinel = 'anonymous-limiter-throw-sentinel-1f9a2e'
    const presentedTokenSentinel = 'eak_anonymous_limiter_token_sentinel_21aa45'
    const authorizationHeaderSentinel = `Bearer ${presentedTokenSentinel}`
    const observer = vi.fn(async () => undefined)
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      setApiV1ModelsSuccessObserverForTests(observer)
      setApiV1ModelsLimiterFailureInjectionMessageForTests(thrownSecretSentinel)
      setApiV1ModelsLimiterFailureInjectionStageForTests('anonymous')

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
      })

      const response = await GET(request)
      const body = await response.json()
      const bodyText = JSON.stringify(body)
      const stderrOutput = stderrWriteSpy.mock.calls
        .map((call) => call.map((arg) => String(arg)).join(' '))
        .join(' ')
      const structuredLogOutput = mocks.createStructuredLog.mock.calls
        .map((call) => call.map((arg) => JSON.stringify(arg)).join(' '))
        .join(' ')

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(observer).not.toHaveBeenCalled()
      expect(stderrWriteSpy).toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith({
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_anonymous' },
      })
      expect(bodyText).not.toContain(thrownSecretSentinel)
      expect(bodyText).not.toContain(presentedTokenSentinel)
      expect(bodyText).not.toContain(authorizationHeaderSentinel)
      expect(stderrOutput).not.toContain(thrownSecretSentinel)
      expect(stderrOutput).not.toContain(presentedTokenSentinel)
      expect(stderrOutput).not.toContain(authorizationHeaderSentinel)
      expect(structuredLogOutput).not.toContain(thrownSecretSentinel)
      expect(structuredLogOutput).not.toContain(presentedTokenSentinel)
      expect(structuredLogOutput).not.toContain(authorizationHeaderSentinel)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('returns 429 when token limiter dependency throws without auth leakage', async () => {
    const thrownSecretSentinel = 'token-limiter-throw-sentinel-c8d2ff'
    const presentedTokenSentinel = 'eak_token_limiter_token_sentinel_93bb12'
    const authorizationHeaderSentinel = `Bearer ${presentedTokenSentinel}`
    const observer = vi.fn(async () => undefined)
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      setApiV1ModelsSuccessObserverForTests(observer)
      setApiV1ModelsLimiterFailureInjectionMessageForTests(thrownSecretSentinel)
      setApiV1ModelsLimiterFailureInjectionStageForTests('token')

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: authorizationHeaderSentinel },
      })

      const response = await GET(request)
      const body = await response.json()
      const bodyText = JSON.stringify(body)
      const stderrOutput = stderrWriteSpy.mock.calls
        .map((call) => call.map((arg) => String(arg)).join(' '))
        .join(' ')
      const structuredLogOutput = mocks.createStructuredLog.mock.calls
        .map((call) => call.map((arg) => JSON.stringify(arg)).join(' '))
        .join(' ')

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(observer).not.toHaveBeenCalled()
      expect(stderrWriteSpy).toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith({
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_token' },
      })
      expect(bodyText).not.toContain(thrownSecretSentinel)
      expect(bodyText).not.toContain(presentedTokenSentinel)
      expect(bodyText).not.toContain(authorizationHeaderSentinel)
      expect(bodyText).not.toContain('Bearer ')
      expect(stderrOutput).not.toContain(thrownSecretSentinel)
      expect(stderrOutput).not.toContain(presentedTokenSentinel)
      expect(stderrOutput).not.toContain(authorizationHeaderSentinel)
      expect(structuredLogOutput).not.toContain(thrownSecretSentinel)
      expect(structuredLogOutput).not.toContain(presentedTokenSentinel)
      expect(structuredLogOutput).not.toContain(authorizationHeaderSentinel)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('returns 429 when token-present limiter dependency throws without token or header leakage', async () => {
    const thrownSecretSentinel = 'token-present-limiter-throw-sentinel-54ca11'
    const presentedTokenSentinel = 'eak_token_present_limiter_token_sentinel_38dd72'
    const authorizationHeaderSentinel = `Bearer ${presentedTokenSentinel}`
    const observer = vi.fn(async () => undefined)
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      setApiV1ModelsSuccessObserverForTests(observer)
      setApiV1ModelsLimiterFailureInjectionMessageForTests(thrownSecretSentinel)
      setApiV1ModelsLimiterFailureInjectionStageForTests('token_present')

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: authorizationHeaderSentinel },
      })

      const response = await GET(request)
      const body = await response.json()
      const bodyText = JSON.stringify(body)
      const stderrOutput = stderrWriteSpy.mock.calls
        .map((call) => call.map((arg) => String(arg)).join(' '))
        .join(' ')
      const structuredLogOutput = mocks.createStructuredLog.mock.calls
        .map((call) => call.map((arg) => JSON.stringify(arg)).join(' '))
        .join(' ')

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(observer).not.toHaveBeenCalled()
      expect(stderrWriteSpy).toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith({
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_token_present' },
      })
      expect(bodyText).not.toContain(thrownSecretSentinel)
      expect(bodyText).not.toContain(presentedTokenSentinel)
      expect(bodyText).not.toContain(authorizationHeaderSentinel)
      expect(bodyText).not.toContain('Bearer ')
      expect(stderrOutput).not.toContain(thrownSecretSentinel)
      expect(stderrOutput).not.toContain(presentedTokenSentinel)
      expect(stderrOutput).not.toContain(authorizationHeaderSentinel)
      expect(structuredLogOutput).not.toContain(thrownSecretSentinel)
      expect(structuredLogOutput).not.toContain(presentedTokenSentinel)
      expect(structuredLogOutput).not.toContain(authorizationHeaderSentinel)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('keeps limiter dependency failure fail-closed when structured logger throws', async () => {
    const observer = vi.fn(async () => undefined)
    const thrownSecretSentinel = 'logger-throw-sentinel-c3d4e5'
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      setApiV1ModelsSuccessObserverForTests(observer)
      setApiV1ModelsLimiterFailureInjectionMessageForTests(thrownSecretSentinel)
      setApiV1ModelsLimiterFailureInjectionStageForTests('token')
      mocks.createStructuredLog.mockImplementation(() => {
        throw new Error(`structured-log-failed-${thrownSecretSentinel}`)
      })

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_logger_throw_case' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(observer).not.toHaveBeenCalled()
      expect(stderrWriteSpy).not.toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith({
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_token' },
      })
      expect(JSON.stringify(body)).not.toContain(thrownSecretSentinel)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('throttles limiter dependency failure telemetry to one emission per stage per 10s window', async () => {
    vi.useFakeTimers()
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      const requestByStage = Object.freeze({
        anonymous: new NextRequest('http://localhost/api/v1/models', { method: 'GET' }),
        token_present: new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: { authorization: 'Bearer eak_throttle_present' },
        }),
        token: new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: { authorization: 'Bearer eak_throttle_token' },
        }),
      })

      for (const stage of ['anonymous', 'token_present', 'token'] as const) {
        setApiV1ModelsLimiterFailureInjectionStageForTests(stage)

        const firstResponse = await GET(requestByStage[stage])
        const secondResponse = await GET(requestByStage[stage])

        expect(firstResponse.status).toBe(429)
        expect(await firstResponse.json()).toEqual({ success: false, data: null, error: 'rate_limited' })
        expect(secondResponse.status).toBe(429)
        expect(await secondResponse.json()).toEqual({ success: false, data: null, error: 'rate_limited' })
      }

      setApiV1ModelsLimiterFailureInjectionStageForTests('anonymous')
      vi.advanceTimersByTime(10_001)

      const anonymousAfterWindowResponse = await GET(requestByStage.anonymous)
      expect(anonymousAfterWindowResponse.status).toBe(429)
      expect(await anonymousAfterWindowResponse.json()).toEqual({ success: false, data: null, error: 'rate_limited' })

      expect(mocks.createStructuredLog).toHaveBeenCalledTimes(4)
      expect(mocks.createStructuredLog).toHaveBeenNthCalledWith(1, {
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_anonymous' },
      })
      expect(mocks.createStructuredLog).toHaveBeenNthCalledWith(2, {
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_token_present' },
      })
      expect(mocks.createStructuredLog).toHaveBeenNthCalledWith(3, {
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_token' },
      })
      expect(mocks.createStructuredLog).toHaveBeenNthCalledWith(4, {
        level: 'warn',
        event: 'api_v1_models_rate_limiter_failed',
        metadata: { stage: 'rate_limit_anonymous' },
      })
      expect(stderrWriteSpy).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
      stderrWriteSpy.mockRestore()
    }
  })

  test('rate limits repeated missing Authorization requests before DB allocation', async () => {
    const request = new NextRequest('http://localhost/api/v1/models', { method: 'GET' })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    }

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rate limits malformed or missing auth regardless of forwarded header rotation and never allocates DB', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          'x-forwarded-for': `203.0.113.${attempt}`,
          'x-real-ip': `198.51.100.${attempt}`,
          ...(attempt % 2 === 0 ? Object.freeze({ authorization: 'Token malformed' }) : Object.freeze({})),
        }),
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    }

    const blockedRequest = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: {
        'x-forwarded-for': '203.0.113.250',
        'x-real-ip': '198.51.100.250',
      },
    })

    const blockedResponse = await GET(blockedRequest)
    const blockedBody = await blockedResponse.json()

    expect(blockedResponse.status).toBe(429)
    expect(blockedBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('applies Authorization Bearer parser parity corpus for accepted and rejected headers', async () => {
    const observer = vi.fn(async () => undefined)
    setApiV1ModelsSuccessObserverForTests(observer)

    const authenticate = vi.fn(async ({ presentedKey, model }: { presentedKey: string; model: string }) => {
      if (presentedKey !== 'eak_valid_one_model' || model !== 'gpt-5.4') {
        return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
      }

      return Object.freeze({
        ok: true,
        model: 'gpt-5.4',
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    for (const acceptedAuthorizationHeader of ACCEPTED_BEARER_AUTHORIZATION_HEADERS) {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: {
          authorization: materializeBearerAuthorizationHeader(acceptedAuthorizationHeader, 'eak_valid_one_model'),
        },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
      })
    }

    expect(observer).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)
    for (const observerCall of observer.mock.calls) {
      expect(observerCall).toEqual([['gpt-5.4']])
    }
    const expectedAuthCall = Object.freeze({
      presentedKey: 'eak_valid_one_model',
      model: 'gpt-5.4',
    })
    const matchingModelAuthCalls = authenticate.mock.calls.filter(([authInput]) => authInput?.model === 'gpt-5.4')

    expect(matchingModelAuthCalls).toHaveLength(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)
    for (const authenticateCall of matchingModelAuthCalls) {
      expect(authenticateCall).toEqual([expectedAuthCall])
    }
    expect(mocks.poolEnd).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)

    const rejectedObserver = vi.fn(async () => undefined)
    setApiV1ModelsSuccessObserverForTests(rejectedObserver)

    const rejectedStatuses = await REJECTED_BEARER_AUTHORIZATION_HEADERS.reduce(
      async (statusesPromise, { authorizationHeader }) => {
        const statuses = await statusesPromise
        const request = new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: { authorization: authorizationHeader },
        })

        const response = await GET(request)
        const body = await response.json()

        return Object.freeze([
          ...statuses,
          Object.freeze({
            authorization: authorizationHeader,
            status: response.status,
            body,
            challenge: response.headers.get('www-authenticate'),
          }),
        ])
      },
      Promise.resolve(Object.freeze([] as ReadonlyArray<{
        authorization: string
        status: number
        body: unknown
        challenge: string | null
      }>)),
    )

    expect(rejectedStatuses).toEqual(
      REJECTED_BEARER_AUTHORIZATION_HEADERS.map(({ authorizationHeader }) =>
        Object.freeze({
          authorization: authorizationHeader,
          status: 401,
          body: Object.freeze({ success: false, data: null, error: 'unauthorized' }),
          challenge: 'Bearer realm="everyones-api"',
        }),
      ),
    )

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)
    expect(rejectedObserver).not.toHaveBeenCalled()
  })

  test('returns 401 on auth rejection, does not invoke success observer, and closes pool', async () => {
    let observerCallCount = 0
    setApiV1ModelsSuccessObserverForTests(async () => {
      observerCallCount += 1
    })

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_invalid' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(observerCallCount).toBe(0)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns only models that authenticate for the presented buyer key', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async ({ model }: { model: string }) => {
          if (model === 'gpt-5.4') {
            return Object.freeze({
              ok: true,
              model: 'gpt-5.4',
              buyerApiKeyId: 'buyer-key-id',
              buyerUserId: 'buyer-user-id',
            })
          }

          return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid_one_model' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      object: 'list',
      data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
    })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns authenticated models when one candidate auth probe throws, logs sanitized probe warning, and closes pool', async () => {
    const thrownSecretSentinel = 'probe-secret-sentinel-raw-value-7f83ac'
    const presentedTokenSentinel = 'eak_probe_token_sentinel_92fa11'
    const authorizationHeaderSentinel = `Bearer ${presentedTokenSentinel}`
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
        Object.freeze({
          authenticate: vi.fn(async ({ model }: { model: string }) => {
            if (model === 'gpt-5.5') {
              throw new Error(`probe failure ${thrownSecretSentinel}`)
            }

            if (model === 'gpt-5.4') {
              return Object.freeze({
                ok: true,
                model: 'gpt-5.4',
                buyerApiKeyId: 'buyer-key-id',
                buyerUserId: 'buyer-user-id',
              })
            }

            return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
          }),
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: authorizationHeaderSentinel },
      })

      const response = await GET(request)
      const body = await response.json()

      const stderrOutput = stderrWriteSpy.mock.calls
        .map((call) => call.map((arg) => String(arg)).join(' '))
        .join(' ')
      const structuredLogOutput = mocks.createStructuredLog.mock.calls
        .map((call) => call.map((arg) => JSON.stringify(arg)).join(' '))
        .join(' ')

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
      })
      expect(stderrWriteSpy).toHaveBeenCalled()
      expect(stderrOutput).not.toContain(thrownSecretSentinel)
      expect(stderrOutput).not.toContain(presentedTokenSentinel)
      expect(stderrOutput).not.toContain(authorizationHeaderSentinel)
      expect(structuredLogOutput).not.toContain(thrownSecretSentinel)
      expect(structuredLogOutput).not.toContain(presentedTokenSentinel)
      expect(structuredLogOutput).not.toContain(authorizationHeaderSentinel)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith({
        level: 'warn',
        event: 'api_v1_models_auth_probe_failed',
        metadata: { stage: 'auth_probe' },
      })
      expect(mocks.createStructuredLog).not.toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          event: 'api_v1_models_unavailable',
        }),
      )
      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('continues auth probing when auth-probe structured telemetry throws and still returns authenticated models', async () => {
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      mocks.createStructuredLog.mockImplementation(({ event }: { event: string }) => {
        if (event === 'api_v1_models_auth_probe_failed') {
          throw new Error('auth-probe-structured-log-failed')
        }

        return 'structured-log'
      })

      mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
        Object.freeze({
          authenticate: vi.fn(async ({ model }: { model: string }) => {
            if (model === 'gpt-5.5') {
              throw new Error('probe failure')
            }

            if (model === 'gpt-5.4') {
              return Object.freeze({
                ok: true,
                model: 'gpt-5.4',
                buyerApiKeyId: 'buyer-key-id',
                buyerUserId: 'buyer-user-id',
              })
            }

            return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
          }),
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_auth_probe_logger_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
      })
      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
      expect(stderrWriteSpy).not.toHaveBeenCalled()
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('continues auth probing when auth-probe stderr telemetry write throws and still returns authenticated models', async () => {
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('auth-probe-stderr-write-failed')
    })

    try {
      mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
        Object.freeze({
          authenticate: vi.fn(async ({ model }: { model: string }) => {
            if (model === 'gpt-5.5') {
              throw new Error('probe failure')
            }

            if (model === 'gpt-5.4') {
              return Object.freeze({
                ok: true,
                model: 'gpt-5.4',
                buyerApiKeyId: 'buyer-key-id',
                buyerUserId: 'buyer-user-id',
              })
            }

            return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
          }),
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_auth_probe_stderr_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
      })
      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('rate limits repeated valid token requests', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async ({ model }: { model: string }) =>
          Object.freeze({
            ok: true,
            model,
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid_rate_limited' },
    })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await GET(request)
      expect(response.status).toBe(200)
    }

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
  })

  test('rate limits rotating syntactically valid bearer tokens before additional DB/auth probe work', async () => {
    const authenticate = vi.fn(async () => Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' }))

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: `Bearer eak_rotating_${attempt}` },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    }

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
    expect(authenticate).toHaveBeenCalledTimes(80)

    const blockedRequest = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_rotating_20' },
    })

    const blockedResponse = await GET(blockedRequest)
    const blockedBody = await blockedResponse.json()

    expect(blockedResponse.status).toBe(429)
    expect(blockedBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
    expect(authenticate).toHaveBeenCalledTimes(80)
  })

  test('missing or malformed auth traffic does not rate-limit the first valid bearer request', async () => {
    const authenticate = vi.fn(async ({ presentedKey, model }: { presentedKey: string; model: string }) => {
      if (presentedKey !== 'eak_valid_after_anon_burst' || model !== 'gpt-5.4') {
        return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
      }

      return Object.freeze({
        ok: true,
        model: 'gpt-5.4',
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const malformedOrMissingRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers:
          attempt % 2 === 0
            ? Object.freeze({
                'x-forwarded-for': `203.0.113.${attempt}`,
                'x-real-ip': `198.51.100.${attempt}`,
                authorization: 'Token malformed',
              })
            : Object.freeze({
                'x-forwarded-for': `203.0.113.${attempt}`,
                'x-real-ip': `198.51.100.${attempt}`,
              }),
      })

      const response = await GET(malformedOrMissingRequest)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    }

    const validRequest = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid_after_anon_burst' },
    })

    const validResponse = await GET(validRequest)
    const validBody = await validResponse.json()

    expect(validResponse.status).toBe(200)
    expect(validBody).toEqual({
      object: 'list',
      data: [{ id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' }],
    })
    expect(authenticate).toHaveBeenCalled()
  })

  test('returns all allowed models when key authenticates for each model', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async ({ model }: { model: string }) =>
          Object.freeze({
            ok: true,
            model,
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
          }),
        ),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid_all_models' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      object: 'list',
      data: [
        { id: 'gpt-5.5', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.3-codex', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.3-codex-spark', object: 'model', created: 0, owned_by: 'everyones-api' },
      ],
    })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('deduplicates models when auth normalizes multiple probes to one model id', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async ({ model }: { model: string }) => {
          if (model === 'gpt-5.5' || model === 'gpt-5.4') {
            return Object.freeze({
              ok: true,
              model: 'gpt-5.5',
              buyerApiKeyId: 'buyer-key-id',
              buyerUserId: 'buyer-user-id',
            })
          }

          return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid_normalized' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      object: 'list',
      data: [{ id: 'gpt-5.5', object: 'model', created: 0, owned_by: 'everyones-api' }],
    })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 when withDatabaseClient throws', async () => {
    mocks.withDatabaseClient.mockRejectedValueOnce(new Error('db offline'))

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(mocks.createStructuredLog).toHaveBeenCalledWith({
      level: 'error',
      event: 'api_v1_models_unavailable',
      metadata: { stage: 'request' },
    })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns strict 503 JSON when unavailable structured telemetry throws', async () => {
    mocks.withDatabaseClient.mockRejectedValueOnce(new Error('db offline'))
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      mocks.createStructuredLog.mockImplementation(({ event }: { event: string }) => {
        if (event === 'api_v1_models_unavailable') {
          throw new Error('unavailable-structured-log-failed')
        }

        return 'structured-log'
      })

      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_unavailable_logger_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(stderrWriteSpy).not.toHaveBeenCalled()
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('returns strict 503 JSON when unavailable stderr telemetry write throws', async () => {
    mocks.withDatabaseClient.mockRejectedValueOnce(new Error('db offline'))
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('unavailable-stderr-write-failed')
    })

    try {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_unavailable_stderr_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(response.headers.get('content-type')).not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('returns 503 when loadConfig throws and does not call pool.end', async () => {
    mocks.loadConfig.mockImplementationOnce(() => {
      throw new Error('bad config')
    })

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.poolEnd).not.toHaveBeenCalled()
  })

  test('returns 503 when createDatabasePool throws and does not call pool.end', async () => {
    mocks.createDatabasePool.mockImplementationOnce(() => {
      throw new Error('pool create failed')
    })

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(mocks.poolEnd).not.toHaveBeenCalled()
  })

  test('preserves successful model-list response when pool end fails and logs sanitized cleanup diagnostics', async () => {
    mocks.poolEnd.mockRejectedValueOnce(new Error('close failed'))

    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate,
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/models', {
      method: 'GET',
      headers: { authorization: 'Bearer eak_valid' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      object: 'list',
      data: [
        { id: 'gpt-5.5', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.3-codex', object: 'model', created: 0, owned_by: 'everyones-api' },
        { id: 'gpt-5.3-codex-spark', object: 'model', created: 0, owned_by: 'everyones-api' },
      ],
    })
    expect(authenticate).toHaveBeenCalledTimes(4)
    expect(mocks.createStructuredLog).toHaveBeenCalledWith({
      level: 'warn',
      event: 'api_v1_models_pool_cleanup_failed',
      metadata: { stage: 'pool_end' },
    })
  })

  test('preserves primary response when pool cleanup structured telemetry throws', async () => {
    mocks.poolEnd.mockRejectedValueOnce(new Error('close failed'))
    mocks.createStructuredLog.mockImplementation(({ event }: { event: string }) => {
      if (event === 'api_v1_models_pool_cleanup_failed') {
        throw new Error('pool-cleanup-structured-log-failed')
      }

      return 'structured-log'
    })

    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    try {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_cleanup_logger_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [
          { id: 'gpt-5.5', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.3-codex', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.3-codex-spark', object: 'model', created: 0, owned_by: 'everyones-api' },
        ],
      })
      expect(stderrWriteSpy).not.toHaveBeenCalled()
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })

  test('preserves primary response when pool cleanup stderr telemetry write throws', async () => {
    mocks.poolEnd.mockRejectedValueOnce(new Error('close failed'))

    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('pool-cleanup-stderr-write-failed')
    })

    try {
      const request = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: { authorization: 'Bearer eak_cleanup_stderr_throw' },
      })

      const response = await GET(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        object: 'list',
        data: [
          { id: 'gpt-5.5', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.4', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.3-codex', object: 'model', created: 0, owned_by: 'everyones-api' },
          { id: 'gpt-5.3-codex-spark', object: 'model', created: 0, owned_by: 'everyones-api' },
        ],
      })
    } finally {
      stderrWriteSpy.mockRestore()
    }
  })
})
