import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { AppConfig } from '@/config/env'
import type {
  ConnectorStreamEvent,
  SupplierConnector,
  SupplierConnectorType,
} from '@/modules/connector/supplier-connector'
import type { OpenAiChatCompletionChunk } from '@/modules/gateway/gateway-openai-chat-completion-formatter'
import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'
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
    createBillingRepository: vi.fn(),
    createSupplierRepository: vi.fn(),
    createMockSupplierConnector: vi.fn(),
    createCLIProxySidecarConnector: vi.fn(),
    createStructuredLog: vi.fn(() => 'structured-log'),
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

vi.mock('@/modules/gateway/gateway-buyer-key-db-auth-service', () => ({
  createGatewayBuyerKeyDbAuthService: mocks.createGatewayBuyerKeyDbAuthService,
}))

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: mocks.createSupplierRepository,
}))

vi.mock('@/modules/connector/mock-supplier-connector', () => ({
  createMockSupplierConnector: mocks.createMockSupplierConnector,
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: mocks.createCLIProxySidecarConnector,
}))

vi.mock('@/modules/observability/logger', () => ({
  createStructuredLog: mocks.createStructuredLog,
}))

import {
  POST,
  resetV1ChatCompletionsRouteRateLimiterForTests,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsGatewayHandlerForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
  setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests,
} from '../../app/api/v1/chat/completions/route'

type InjectedGatewayHandler = Parameters<typeof setV1ChatCompletionsGatewayHandlerForTests>[0]
type SseChunk = OpenAiChatCompletionChunk
type SupplierAccountLookup = Awaited<ReturnType<SupplierRepository['findSupplierAccountById']>>

function createSupplierConnector(events: readonly ConnectorStreamEvent[]): SupplierConnector {
  return Object.freeze({
    startConnection: vi.fn(async () => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' as const })),
    completeConnection: vi.fn(async () => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' as const })),
    refreshHealth: vi.fn(async () => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' as const })),
    executeStreamingRequest: async function* () {
      for (const event of events) {
        yield event
      }
    },
  })
}

function createSupplierAccount(connectorType: SupplierConnectorType): NonNullable<SupplierAccountLookup> {
  return Object.freeze({
    id: 'supplier-account-id',
    connectorSessionId: 'connector-session-id',
    supplierUserId: 'supplier-user-id',
    provider: 'openai',
    planTier: null,
    accountLabel: 'test-account',
    connectorType,
    authId: 'auth-id',
    connectorAccountRef: 'connector-account-ref',
    encryptedCredentialRef: null,
    routeWeight: 100,
    status: 'active',
    healthState: 'healthy',
    lastHealthCheckAt: null,
    lastTokenRefreshAt: null,
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: null,
    createdAt: '2026-04-25T00:00:00.000Z',
    updatedAt: '2026-04-25T00:00:00.000Z',
    disabledAt: null,
  })
}

function createTestConfig(cliproxySidecar: AppConfig['cliproxySidecar']): AppConfig {
  return Object.freeze({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar,
  })
}

function createRepositoryMock(supplierAccount: SupplierAccountLookup): Pick<SupplierRepository, keyof SupplierRepository> {
  return Object.freeze({
    findSupplierAccountById: vi.fn(async () => supplierAccount),
    createGatewayRequest: vi.fn(async () => undefined),
    completeGatewayRequest: vi.fn(async () => undefined),
    setGatewayRequestUpstreamRequestId: vi.fn(async () => undefined),
    failGatewayRequest: vi.fn(async () => undefined),
    abortGatewayRequest: vi.fn(async () => undefined),
    createRouteAttempt: vi.fn(async () => undefined),
    completeRouteAttempt: vi.fn(async () => undefined),
    failRouteAttempt: vi.fn(async () => undefined),
    abortRouteAttempt: vi.fn(async () => undefined),
    appendUsageEvent: vi.fn(async () => undefined),
    assertSupplierUserCanConnect: vi.fn(async () => undefined),
    createConnectorSession: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    reserveConnectorSession: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    reserveUnknownConnectorSession: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    reserveUnknownConnectorSessionById: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    markConnectorSessionCompletionUnknown: vi.fn(async () => undefined),
    markConnectorSessionCompletionRetryable: vi.fn(async () => undefined),
    failConnectorSession: vi.fn(async () => undefined),
    finalizeConnection: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    listSupplierAccountsByUserId: vi.fn(async () => Object.freeze([])),
    listAdminSupplierAccounts: vi.fn(async () => Object.freeze([])),
    updateAdminSupplierAccountPoolSettings: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    deleteAdminSupplierAccount: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    markSupplierHealthChecking: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    updateSupplierHealth: vi.fn(async () => {
      throw new Error('not_implemented_for_test')
    }),
    listRouteAttemptsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
    listUsageEventsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
    findGatewayRequestBillingAttributionByUpstreamRequestId: vi.fn(async () => null),
    findSupplierAccountByConnectorAccountRef: vi.fn(async () => null),
    markGatewayRequestSupplierPayoutUnmatched: vi.fn(async () => undefined),
    listBuyerPoolAvailability: vi.fn(async () => []),
    getSupplierDashboardSummary: vi.fn(async () => Object.freeze({
      payableBalanceUsdCents: 0,
      earnedLast7dUsdCents: 0,
      platformFeeLast7dUsdCents: 0,
      hostedSessionsLast7d: 0,
      activeAccountCount: 0,
    })),
    findOneRoutableSupplierAccountForTier: vi.fn(async () => null),
  })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSseChunk(value: unknown): value is SseChunk {
  if (!isPlainObject(value) || value.object !== 'chat.completion.chunk') {
    return false
  }

  if (typeof value.id !== 'string' || typeof value.created !== 'number' || typeof value.model !== 'string') {
    return false
  }

  if (!Array.isArray(value.choices) || value.choices.length !== 1) {
    return false
  }

  const choice = value.choices[0]
  if (!isPlainObject(choice) || choice.index !== 0) {
    return false
  }

  if (choice.finish_reason !== null && choice.finish_reason !== 'stop') {
    return false
  }

  if (!isPlainObject(choice.delta)) {
    return false
  }

  const deltaKeys = Object.keys(choice.delta)
  if (deltaKeys.length === 0) {
    return true
  }

  if (deltaKeys.length !== 1) {
    return false
  }

  return choice.delta.role === 'assistant' || typeof choice.delta.content === 'string'
}

function toHashBucket(value: string, bucketHexLength: number): string {
  return createHash('sha256').update(value).digest('hex').slice(0, bucketHexLength)
}

const PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH = 4
const VALID_JSON_CONTENT_LENGTH = '1048576'

const DISPLAY_PREFIX_VALID_KEY = 'eak_validco_target_good'
const DISPLAY_PREFIX_VALID_BUCKET = '479e'
const DISPLAY_PREFIX_INVALID_KEYS = Object.freeze([
  'eak_validco_invalid_4',
  'eak_validco_invalid_46',
  'eak_validco_invalid_51',
  'eak_validco_invalid_52',
  'eak_validco_invalid_57',
  'eak_validco_invalid_83',
  'eak_validco_invalid_84',
  'eak_validco_invalid_96',
  'eak_validco_invalid_97',
  'eak_validco_invalid_100',
  'eak_validco_invalid_107',
  'eak_validco_invalid_109',
  'eak_validco_invalid_115',
  'eak_validco_invalid_119',
  'eak_validco_invalid_120',
  'eak_validco_invalid_123',
  'eak_validco_invalid_130',
  'eak_validco_invalid_140',
  'eak_validco_invalid_159',
  'eak_validco_invalid_179',
] as const)

describe('api v1 chat completions route', () => {
  beforeEach(() => {
    mocks.loadConfig.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createGatewayBuyerKeyDbAuthService.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.createMockSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()
    mocks.createStructuredLog.mockReset()
    mocks.createStructuredLog.mockReturnValue('structured-log')
    mocks.poolEnd.mockClear()

    resetV1ChatCompletionsRouteStateForTests()
    resetV1ChatCompletionsRouteRateLimiterForTests()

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

    mocks.createBillingRepository.mockReturnValue(
      Object.freeze({
        getBuyerBalanceUsdCents: vi.fn(async () => 100_000),
        getTierPricing: vi.fn(async () => null),
        chargeForRequest: vi.fn(async () => undefined),
        creditSupplierShareForUsage: vi.fn(async () => undefined),
        adminTopUp: vi.fn(async () => 0),
      }),
    )

    mocks.createBuyerApiKeyRepository.mockReturnValue(Object.freeze({ findActiveForVerificationByPrefix: vi.fn() }))
    mocks.createSupplierRepository.mockReturnValue(createRepositoryMock(createSupplierAccount('cliproxy_sidecar')))
    const defaultStreamingConnector = createSupplierConnector(
      Object.freeze([
        Object.freeze({
          type: 'first_token' as const,
          occurredAt: '2026-04-25T00:00:00.000Z',
          upstreamRequestId: 'mock-upstream-request',
        }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-25T00:00:00.005Z',
          usage: Object.freeze({ inputTokens: 0, outputTokens: 0, billableUnits: 0 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-25T00:00:00.010Z' }),
      ]),
    )

    mocks.createMockSupplierConnector.mockReturnValue(defaultStreamingConnector)
    mocks.createCLIProxySidecarConnector.mockReturnValue(defaultStreamingConnector)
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
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('passes selected tier, authenticated model, authId, and execution session through internal routing', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'pro',
          }),
        ),
      }),
    )

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'codex.user@example.com',
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)

    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({ frames: Object.freeze([Object.freeze({ type: 'done' })]) }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const rawBody = Object.freeze({ model: 'gpt-5.5', messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]) })
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      }),
      body: JSON.stringify(rawBody),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(supplierRouteResolver).toHaveBeenCalledWith(
      Object.freeze({
        tier: 'pro',
        model: 'gpt-5.5',
        rawBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )
    expect(gatewayHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'codex.user@example.com',
        executionSessionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    )
    expect(JSON.stringify(body)).not.toContain('codex.user@example.com')
  })

  test('returns 503 when supplier route omits authId and does not call gateway handler', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'pro',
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

    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({ frames: Object.freeze([Object.freeze({ type: 'done' })]) }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      }),
      body: JSON.stringify(Object.freeze({ model: 'gpt-5.5', messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]) })),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(gatewayHandler).not.toHaveBeenCalled()
    expect(JSON.stringify(body)).not.toContain('supplier-account-id')
  })

  test('partitions chat limiter by bearer key and returns 429 on 21st authenticated request before downstream gateway handler', async () => {
    const sentinel = 'chat-rate-limited-handler-should-not-run'
    let gatewayInvocationCount = 0

    setV1ChatCompletionsGatewayHandlerForTests(async () => {
      gatewayInvocationCount += 1
      throw new Error(sentinel)
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const unauthorizedRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({ 'content-type': 'application/json' }),
      body: JSON.stringify(Object.freeze({ model: 'gpt-4.1', messages: Object.freeze([{ role: 'user', content: 'hi' }]) })),
    })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const unauthorizedResponse = await POST(unauthorizedRequest)
      expect(unauthorizedResponse.status).toBe(401)
    }

    const createValidBearerRequest = (): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      }),
      body: JSON.stringify(
        Object.freeze({
          model: 'gpt-4.1',
          stream: false,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
        }),
      ),
    })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const allowedResponse = await POST(createValidBearerRequest())
      expect(allowedResponse.status).toBe(503)
    }

    expect(gatewayInvocationCount).toBe(20)
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)

    const rateLimitedResponse = await POST(createValidBearerRequest())
    expect(rateLimitedResponse.status).toBe(429)
    expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()
    expect(rateLimitedResponse.headers.get('content-type') ?? '').toContain('application/json')
    expect(rateLimitedResponse.headers.get('content-type') ?? '').not.toContain('text/event-stream')

    const body = await rateLimitedResponse.json()
    expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
    expect(JSON.stringify(body)).not.toContain(sentinel)
    expect(gatewayInvocationCount).toBe(20)
  })

  test('stream=true rate-limited request fails closed as JSON 429 and does not reach downstream handler', async () => {
    const sentinel = 'streaming-chat-rate-limited-handler-should-not-run'
    let gatewayInvocationCount = 0

    setV1ChatCompletionsGatewayHandlerForTests(async () => {
      gatewayInvocationCount += 1
      throw new Error(sentinel)
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const createValidStreamingRequest = (): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      }),
      body: JSON.stringify(
        Object.freeze({
          model: 'gpt-4.1',
          stream: true,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
        }),
      ),
    })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const allowedResponse = await POST(createValidStreamingRequest())
      expect(allowedResponse.status).toBe(503)
    }

    expect(gatewayInvocationCount).toBe(20)
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)

    const rateLimitedResponse = await POST(createValidStreamingRequest())
    expect(rateLimitedResponse.status).toBe(429)
    expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()
    const contentType = rateLimitedResponse.headers.get('content-type') ?? ''
    expect(contentType).toContain('application/json')
    expect(contentType).not.toContain('text/event-stream')

    const bodyText = await rateLimitedResponse.text()
    expect(bodyText).not.toContain('data: [DONE]')
    expect(bodyText).not.toContain('data: ')
    const body = JSON.parse(bodyText) as unknown
    expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
    expect(bodyText).not.toContain(sentinel)
    expect(gatewayInvocationCount).toBe(20)
  })

  test('coarse presented bearer limiter blocks rotating pre-auth bearer token churn in the same hash bucket on the 21st request', async () => {
    const authenticate = vi.fn(async () => {
      return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate,
      }),
    )

    const rotatingInvalidPresentedKeys = Object.freeze([
      'eak_churn_1ay5',
      'eak_churn_6i03',
      'eak_churn_6jtc',
      'eak_churn_6nus',
      'eak_churn_7ud3',
      'eak_churn_a2xm',
      'eak_churn_ak93',
      'eak_churn_bma5',
      'eak_churn_c16j',
      'eak_churn_ddvy',
      'eak_churn_fvx0',
      'eak_churn_jaxc',
      'eak_churn_l4gf',
      'eak_churn_lfue',
      'eak_churn_ltuv',
      'eak_churn_m3py',
      'eak_churn_oop6',
      'eak_churn_oywh',
      'eak_churn_q9jy',
      'eak_churn_qauj',
      'eak_churn_qnuq',
    ] as const)

    const referenceBucket = toHashBucket(rotatingInvalidPresentedKeys[0], PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH)
    expect(referenceBucket).toHaveLength(PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH)
    expect(rotatingInvalidPresentedKeys.every((key) => toHashBucket(key, PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH) === referenceBucket)).toBe(true)

    const createInvalidBearerRequestWithRotatingForwardedFor = (presentedKey: string, tokenSuffix: number): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: `Bearer ${presentedKey}`,
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        'x-forwarded-for': `203.0.113.${10 + tokenSuffix}`,
      }),
      body: JSON.stringify(
        Object.freeze({
          model: 'gpt-4.1',
          stream: false,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
        }),
      ),
    })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await POST(createInvalidBearerRequestWithRotatingForwardedFor(rotatingInvalidPresentedKeys[attempt], attempt))
      expect(response.status).toBe(401)
    }

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
    expect(authenticate).toHaveBeenCalledTimes(20)

    const rateLimitedResponse = await POST(createInvalidBearerRequestWithRotatingForwardedFor(rotatingInvalidPresentedKeys[20], 20))
    expect(rateLimitedResponse.status).toBe(429)
    expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()
    expect(rateLimitedResponse.headers.get('content-type') ?? '').toContain('application/json')
    expect(rateLimitedResponse.headers.get('content-type') ?? '').not.toContain('text/event-stream')

    const rateLimitedBody = await rateLimitedResponse.json()
    expect(rateLimitedBody).toStrictEqual({ success: false, data: null, error: 'rate_limited' })

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(20)
    expect(authenticate).toHaveBeenCalledTimes(20)
  })

  test('20 invalid tokens sharing valid display prefix do not rate-limit first authenticated valid request', async () => {
    const authenticate = vi.fn(async ({ presentedKey, model }: { presentedKey: string; model: string }) => {
      if (presentedKey === 'eak_validco_target_good') {
        return Object.freeze({
          ok: true,
          model,
          buyerApiKeyId: 'buyer-key-id',
          buyerUserId: 'buyer-user-id',
          selectedTier: 'plus',
        })
      }

      return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const sentinel = 'target-valid-request-reached-gateway-handler'
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      throw new Error(sentinel)
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const validPresentedKey = DISPLAY_PREFIX_VALID_KEY
    const validBucket = toHashBucket(validPresentedKey, 4)
    const invalidPresentedKeys = DISPLAY_PREFIX_INVALID_KEYS

    expect(invalidPresentedKeys).toHaveLength(20)
    expect(validBucket).toBe(DISPLAY_PREFIX_VALID_BUCKET)
    expect(invalidPresentedKeys.every((key) => toHashBucket(key, 1) === validBucket.slice(0, 1))).toBe(true)
    expect(invalidPresentedKeys.every((key) => toHashBucket(key, 4) !== validBucket)).toBe(true)

    const createRequest = (presentedKey: string): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: `Bearer ${presentedKey}`,
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      }),
      body: JSON.stringify(
        Object.freeze({
          model: 'gpt-4.1',
          stream: false,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
        }),
      ),
    })

    for (const invalidPresentedKey of invalidPresentedKeys) {
      const invalidResponse = await POST(createRequest(invalidPresentedKey))
      expect(invalidResponse.status).toBe(401)
    }

    const validResponse = await POST(createRequest(validPresentedKey))
    expect(validResponse.status).toBe(503)

    const validBody = await validResponse.json()
    expect(validBody).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(validBody)).not.toContain(sentinel)

    expect(injectedGatewayHandler).toHaveBeenCalledTimes(1)
    expect(authenticate).toHaveBeenCalledWith({
      presentedKey: validPresentedKey,
      model: 'gpt-4.1',
    })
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
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('fails closed with sanitized JSON 429 when unauthenticated limiter dependency throws', async () => {
    const thrownSentinel = 'limiter-thrown-sentinel-unauthenticated'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests('unauthenticated')

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: 'Token malformed',
          'content-type': 'application/json',
        }),
        body: JSON.stringify(Object.freeze({ model: 'gpt-4.1', messages: Object.freeze([{ role: 'user', content: thrownSentinel }]) })),
      })

      const response = await POST(request)
      const contentType = response.headers.get('content-type') ?? ''
      const bodyText = await response.text()
      const body = JSON.parse(bodyText) as unknown

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')
      expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
      expect(bodyText).not.toContain(thrownSentinel)
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'warn',
          event: 'api_v1_chat_completions_rate_limiter_failed',
          metadata: Object.freeze({ stage: 'rate_limit_unauthenticated' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      const structuredLogCallData = JSON.stringify(mocks.createStructuredLog.mock.calls)
      const stderrCallData = JSON.stringify(stderrSpy.mock.calls)
      expect(structuredLogCallData).not.toContain(thrownSentinel)
      expect(stderrCallData).not.toContain(thrownSentinel)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('throttles repeated limiter dependency failure telemetry per stage while still failing closed with 429', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests('unauthenticated')

      const createRequest = (): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: 'Token malformed',
          'content-type': 'application/json',
        }),
        body: JSON.stringify(Object.freeze({ model: 'gpt-4.1', messages: Object.freeze([{ role: 'user', content: 'hi' }]) })),
      })

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await POST(createRequest())
        const body = await response.json()
        expect(response.status).toBe(429)
        expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
      }

      expect(mocks.createStructuredLog).toHaveBeenCalledTimes(1)
      expect(stderrSpy).toHaveBeenCalledTimes(1)
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('fails closed with sanitized JSON 429 when presented bearer limiter dependency throws before body parse', async () => {
    const thrownSentinel = 'limiter-thrown-sentinel-presented-bearer'
    const presentedToken = 'eak_valid_presented_dependency_throw'
    const authorizationHeader = `Bearer ${presentedToken}`
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests('presented_bearer')

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: '{',
      })

      const response = await POST(request)
      const bodyText = await response.text()
      const body = JSON.parse(bodyText) as unknown

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type') ?? '').toContain('application/json')
      expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
      expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(bodyText).not.toContain(presentedToken)
      expect(bodyText).not.toContain(authorizationHeader)
      expect(bodyText).not.toContain(thrownSentinel)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'warn',
          event: 'api_v1_chat_completions_rate_limiter_failed',
          metadata: Object.freeze({ stage: 'rate_limit_presented_bearer' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      const structuredLogCallData = JSON.stringify(mocks.createStructuredLog.mock.calls)
      const stderrCallData = JSON.stringify(stderrSpy.mock.calls)
      expect(structuredLogCallData).not.toContain(thrownSentinel)
      expect(structuredLogCallData).not.toContain(presentedToken)
      expect(structuredLogCallData).not.toContain(authorizationHeader)
      expect(stderrCallData).not.toContain(thrownSentinel)
      expect(stderrCallData).not.toContain(presentedToken)
      expect(stderrCallData).not.toContain(authorizationHeader)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('fails closed with sanitized JSON 429 when authenticated limiter dependency throws before body parse', async () => {
    const thrownSentinel = 'limiter-thrown-sentinel-authenticated'
    const presentedToken = 'eak_valid_authenticated_dependency_throw'
    const authorizationHeader = `Bearer ${presentedToken}`
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests('authenticated')

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: '{',
      })

      const response = await POST(request)
      const bodyText = await response.text()
      const body = JSON.parse(bodyText) as unknown

      expect(response.status).toBe(429)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type') ?? '').toContain('application/json')
      expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
      expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(bodyText).not.toContain(presentedToken)
      expect(bodyText).not.toContain(authorizationHeader)
      expect(bodyText).not.toContain(thrownSentinel)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'warn',
          event: 'api_v1_chat_completions_rate_limiter_failed',
          metadata: Object.freeze({ stage: 'rate_limit_authenticated' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      const structuredLogCallData = JSON.stringify(mocks.createStructuredLog.mock.calls)
      const stderrCallData = JSON.stringify(stderrSpy.mock.calls)
      expect(structuredLogCallData).not.toContain(thrownSentinel)
      expect(structuredLogCallData).not.toContain(presentedToken)
      expect(structuredLogCallData).not.toContain(authorizationHeader)
      expect(stderrCallData).not.toContain(thrownSentinel)
      expect(stderrCallData).not.toContain(presentedToken)
      expect(stderrCallData).not.toContain(authorizationHeader)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('fails closed with sanitized JSON 429 when limiter telemetry logger throws', async () => {
    const thrownSentinel = 'limiter-telemetry-thrown-sentinel'
    setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests('unauthenticated')
    mocks.createStructuredLog.mockImplementation(() => {
      throw new Error(thrownSentinel)
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Token malformed',
        'content-type': 'application/json',
      }),
      body: JSON.stringify(Object.freeze({ model: 'gpt-4.1', messages: Object.freeze([{ role: 'user', content: 'hi' }]) })),
    })

    const response = await POST(request)
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as unknown

    expect(response.status).toBe(429)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toStrictEqual({ success: false, data: null, error: 'rate_limited' })
    expect(bodyText).not.toContain(thrownSentinel)
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('applies Authorization Bearer parser parity corpus for accepted and rejected headers', async () => {
    const acceptedToken = 'eak_valid_parity'

    const authenticate = vi.fn(async ({ presentedKey, model }: { presentedKey: string; model: string }) => {
      if (presentedKey !== acceptedToken || model !== 'gpt-4.1') {
        return Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })
      }

      return Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'plus',
      })
    })

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const downstreamHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(downstreamHandler)

    for (const acceptedAuthorizationHeader of ACCEPTED_BEARER_AUTHORIZATION_HEADERS) {
      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: materializeBearerAuthorizationHeader(acceptedAuthorizationHeader, acceptedToken),
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
        },
        body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(body.object).toBe('chat.completion')
    }

    expect(downstreamHandler).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)
    expect(authenticate).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)
    for (const authenticateCall of authenticate.mock.calls) {
      expect(authenticateCall).toEqual([{ presentedKey: acceptedToken, model: 'gpt-4.1' }])
    }
    expect(mocks.poolEnd).toHaveBeenCalledTimes(ACCEPTED_BEARER_AUTHORIZATION_HEADERS.length)

    const baselinePoolCallCount = mocks.createDatabasePool.mock.calls.length
    const baselineDownstreamHandlerCallCount = downstreamHandler.mock.calls.length

    const rejectedStatuses = await REJECTED_BEARER_AUTHORIZATION_HEADERS.reduce(
      async (statusesPromise, { authorizationHeader }) => {
        const statuses = await statusesPromise
        const request = new NextRequest('http://localhost/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            authorization: authorizationHeader,
            'content-type': 'application/json',
            'content-length': VALID_JSON_CONTENT_LENGTH,
          },
          body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
        })

        const response = await POST(request)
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

    expect(mocks.createDatabasePool.mock.calls.length).toBe(baselinePoolCallCount)
    expect(downstreamHandler.mock.calls.length).toBe(baselineDownstreamHandlerCallCount)
  })

  test('returns strict 400 for non-JSON content-type before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'text/plain',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test('returns strict 400 for over-limit content-length before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': '1048577',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({ contentLength: 'abc', expectedStatus: 400 }),
    Object.freeze({ contentLength: '-1', expectedStatus: 400 }),
    Object.freeze({ contentLength: '+1', expectedStatus: 400 }),
    Object.freeze({ contentLength: '', expectedStatus: 400 }),
    Object.freeze({ contentLength: '9007199254740993', expectedStatus: 400 }),
  ])('rejects enforceable malformed content-length %p before downstream', async ({ contentLength, expectedStatus }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': contentLength,
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(expectedStatus)

    if (expectedStatus === 400) {
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(response.headers.get('content-type') ?? '').toContain('application/json')
      expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
      expect(injectedGatewayHandler).not.toHaveBeenCalled()
      return
    }

    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test.each([
    Object.freeze({ rawHeaderValue: '1' }),
    Object.freeze({ rawHeaderValue: ' 1' }),
    Object.freeze({ rawHeaderValue: '1 ' }),
  ])('content-length header value %p reaches the same auth path after Headers normalization', async ({ rawHeaderValue }) => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'Application/JSON; Charset=UTF-8',
        'content-length': rawHeaderValue,
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('accepts at-limit content-length and reaches auth path', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'Application/JSON; Charset=UTF-8',
        'content-length': '1048576',
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('accepts missing content-length and proceeds to auth/DB (real browser clients omit it)', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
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

    // Missing content-length is now accepted (real fetch/browser clients don't set it).
    // The request proceeds past the content-length check and hits auth/DB.
    expect(response.status).not.toBe(400)
    expect(mocks.createDatabasePool).toHaveBeenCalled()
  })

  test('returns 400 for invalid JSON and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: '{',
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 400 for missing messages and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns strict 400 for incompatible Accept header on non-stream before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        accept: 'application/xml',
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test('returns strict JSON 400 for incompatible Accept header on stream=true before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        accept: 'application/xml',
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)
    const contentType = response.headers.get('content-type') ?? ''
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as unknown

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(contentType).toContain('application/json')
    expect(contentType).not.toContain('text/event-stream')
    expect(bodyText).not.toContain('data: ')
    expect(bodyText).not.toContain('[DONE]')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({
      accept: 'application/json;q=0, application/xml;q=1',
      caseName: 'application/json has q=0',
    }),
    Object.freeze({
      accept: 'application/*;q=0, application/xml;q=1',
      caseName: 'application/* has q=0',
    }),
  ])('returns strict JSON 400 for non-stream Accept when $caseName before DB/auth/downstream', async ({ accept }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        accept,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test('returns strict JSON 400 for stream=true Accept when text/event-stream has q=0 before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        accept: 'text/event-stream;q=0, application/xml;q=1',
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)
    const contentType = response.headers.get('content-type') ?? ''
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as unknown

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(contentType).toContain('application/json')
    expect(contentType).not.toContain('text/event-stream')
    expect(bodyText).not.toContain('data: ')
    expect(bodyText).not.toContain('[DONE]')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({ accept: 'application/json;q=0.5abc, application/xml;q=1' }),
    Object.freeze({ accept: 'application/json;q=0.1234, application/xml;q=1' }),
    Object.freeze({ accept: 'application/json;q=1.0000, application/xml;q=1' }),
  ])('returns strict JSON 400 for malformed Accept q value on application/json before DB/auth/downstream (%p)', async ({ accept }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
        accept,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({ stream: false, accept: null }),
    Object.freeze({ stream: false, accept: '*/*' }),
    Object.freeze({ stream: true, accept: '*/*' }),
    Object.freeze({ stream: true, accept: 'application/json' }),
    Object.freeze({ stream: false, accept: 'application/xml;q=0.2, application/json; charset=utf-8;q=0.9' }),
    Object.freeze({ stream: false, accept: 'application/*;q=0.8;version=1' }),
    Object.freeze({ stream: true, accept: 'application/xml;q=0.2, text/event-stream; charset=utf-8; q=0.8' }),
  ])('accepts compatible Accept header variants (%p)', async ({ stream, accept }) => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const headers: Record<string, string> = {
      authorization: 'Bearer eak_valid',
      'content-type': 'application/json',
      'content-length': VALID_JSON_CONTENT_LENGTH,
    }

    if (accept !== null) {
      headers.accept = accept
    }

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    if (stream) {
      expect(response.headers.get('content-type') ?? '').toContain('text/event-stream')
    } else {
      expect(response.headers.get('content-type') ?? '').toContain('application/json')
    }
    expect(injectedGatewayHandler).toHaveBeenCalledTimes(1)
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
  })

  test('accepts OpenAI tool metadata and tool-result transcript through the authenticated gateway path', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'delta', delta: 'ok' }), Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        messages: [
          { role: 'user', content: 'hi' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"query":"cwd"}' } }],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '/tmp/project' },
        ],
        tools: [{ type: 'function', function: { name: 'lookup' } }],
        tool_choice: 'auto',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
    expect(injectedGatewayHandler).toHaveBeenCalledTimes(1)
  })

  test('returns strict 400 for unsupported unknown top-level request field before DB/auth/downstream', async () => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.7,
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({
      responseFormat: Object.freeze({ type: 'json_object' }),
      caseName: 'json_object response_format',
    }),
    Object.freeze({
      responseFormat: Object.freeze({
        type: 'json_schema',
        json_schema: Object.freeze({ name: 'x', schema: Object.freeze({}) }),
      }),
      caseName: 'json_schema response_format',
    }),
  ])('returns strict 400 for unsupported $caseName before DB/auth/downstream', async ({ responseFormat }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        messages: [{ role: 'user', content: 'hi' }],
        response_format: responseFormat,
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({
      content: Object.freeze([{ type: 'text', text: 'hi' }]),
      caseName: 'array content parts',
    }),
    Object.freeze({
      content: Object.freeze({ type: 'text', text: 'hi' }),
      caseName: 'plain object content part',
    }),
  ])('returns strict 400 for unsupported multimodal $caseName before DB/auth/downstream', async ({ content }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        messages: [{ role: 'user', content }],
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test.each([
    Object.freeze({ messageField: 'metadata', messageFieldValue: Object.freeze({ trace_id: 'abc' }) }),
    Object.freeze({ messageField: 'refusal', messageFieldValue: 'cannot comply' }),
    Object.freeze({ messageField: 'audio', messageFieldValue: Object.freeze({ voice: 'alloy' }) }),
    Object.freeze({ messageField: 'annotations', messageFieldValue: Object.freeze([]) }),
    Object.freeze({ messageField: 'extra', messageFieldValue: Object.freeze({ any: true }) }),
  ])('returns strict 400 for unsupported unknown message field $messageField before DB/auth/downstream', async ({ messageField, messageFieldValue }) => {
    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        messages: [{ role: 'user', content: 'hi', [messageField]: messageFieldValue }],
      }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createGatewayBuyerKeyDbAuthService).not.toHaveBeenCalled()
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
  })

  test('returns 401 on auth rejection and closes pool', async () => {
    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 when default supplier resolver returns null and closes pool', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => Object.freeze({ success: true, data: null }))
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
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

  test('returns sanitized 503 when supplier resolver throws and closes pool', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () => {
      throw new Error('sensitive resolver failure eak_valid')
    })

    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => Object.freeze({ success: true, data: null }))
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(injectedGatewayHandler).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('default handler uses mock connector when cliproxy sidecar config is null', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(createSupplierAccount('cliproxy_sidecar'))
    mocks.createSupplierRepository.mockReturnValue(repository)

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.object).toBe('chat.completion')
    expect(mocks.createMockSupplierConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('default handler uses cliproxy sidecar connector when cliproxy sidecar config is present and routed account connector type is cliproxy_sidecar', async () => {
    const sidecarConfig = Object.freeze({
      baseUrl: 'http://127.0.0.1:8787',
      timeoutMs: 500,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'http:' as const,
          hostname: '127.0.0.1',
          pathPrefix: '/oauth',
        }),
      ]),
    })

    mocks.loadConfig.mockReturnValue(createTestConfig(sidecarConfig))

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(createSupplierAccount('cliproxy_sidecar'))
    mocks.createSupplierRepository.mockReturnValue(repository)

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.object).toBe('chat.completion')
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledWith(
      Object.freeze({
        config: Object.freeze({
          baseUrl: 'http://127.0.0.1:8787',
          timeoutMs: 500,
          authorizationUrlAllowlist: Object.freeze([
            Object.freeze({
              protocol: 'http:' as const,
              hostname: '127.0.0.1',
              pathPrefix: '/oauth',
            }),
          ]),
        }),
      }),
    )
    expect(mocks.createMockSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns 503 when sidecar connector type is routed in production and sidecar config is null', async () => {
    mocks.loadConfig.mockReturnValue(
      Object.freeze({
        databaseUrl: 'postgres://test',
        redisUrl: 'redis://test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'production',
        cliproxySidecar: null,
      }),
    )

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(createSupplierAccount('cliproxy_sidecar'))
    mocks.createSupplierRepository.mockReturnValue(repository)

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(mocks.createMockSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('default handler path returns OpenAI-compatible JSON for non-stream request and persists lifecycle events', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(createSupplierAccount('cliproxy_sidecar'))
    mocks.createSupplierRepository.mockReturnValue(repository)

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual(
      Object.freeze({
        id: expect.any(String),
        object: 'chat.completion',
        created: expect.any(Number),
        model: 'gpt-5.5',
        choices: Object.freeze([
          Object.freeze({
            index: 0,
            message: Object.freeze({ role: 'assistant', content: '' }),
            finish_reason: 'stop',
          }),
        ]),
        usage: Object.freeze({
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
        }),
      }),
    )
    expect(repository.createGatewayRequest).toHaveBeenCalledTimes(1)
    expect(repository.createRouteAttempt).toHaveBeenCalledTimes(1)
    expect(repository.appendUsageEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'request_started' }))
    expect(repository.appendUsageEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'routed' }))
    expect(repository.appendUsageEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'first_token' }))
    expect(repository.appendUsageEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'completed' }))
    expect(repository.completeRouteAttempt).toHaveBeenCalledTimes(1)
    expect(repository.completeGatewayRequest).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns OpenAI-compatible SSE for stream=true and not internal envelope', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    setV1ChatCompletionsGatewayHandlerForTests(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta', delta: 'hello' }),
            Object.freeze({ type: 'delta', delta: 'world' }),
            Object.freeze({ type: 'done' }),
          ]),
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const bodyText = await response.text()

    const dataLines = bodyText
      .split('\n\n')
      .filter((event) => event.length > 0)
      .map((event) => event.split('\n').find((line) => line.startsWith('data: ')))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('cache-control')).toContain('no-cache')
    expect(dataLines.at(-1)).toBe('data: [DONE]')

    const chunks = dataLines.slice(0, -1).map((line) => {
      expect(line).toBeDefined()
      const parsedChunk: unknown = JSON.parse(line?.slice('data: '.length) ?? '')

      if (!isSseChunk(parsedChunk)) {
        throw new Error('expected_sse_chunk')
      }

      return parsedChunk
    })

    expect(chunks.map((chunk) => chunk.choices[0].delta)).toEqual(
      Object.freeze([
        Object.freeze({ role: 'assistant' }),
        Object.freeze({ content: 'hello' }),
        Object.freeze({ content: 'world' }),
        Object.freeze({}),
      ]),
    )
    expect(chunks.map((chunk) => chunk.choices[0].finish_reason)).toEqual([null, null, null, 'stop'])
    expect(bodyText).not.toContain('"success":true')
    expect(bodyText).not.toContain('"error":null')
    expect(JSON.stringify(bodyText)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('allows real client streams with more than the old 64 frame smoke ceiling', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const deltaFrames = Array.from({ length: 160 }, (_entry, index) => Object.freeze({ type: 'delta' as const, delta: `${index % 10}` }))
    setV1ChatCompletionsGatewayHandlerForTests(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([...deltaFrames, Object.freeze({ type: 'done' as const })]),
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const bodyText = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(bodyText).toContain('data: [DONE]')
    expect(bodyText).not.toContain('upstream_unavailable')
    expect((bodyText.match(/"content":/g) ?? []).length).toBe(160)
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
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const injectedGatewayHandler = vi.fn<InjectedGatewayHandler>(async () => {
      return Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([Object.freeze({ type: 'done' })]),
        }),
      })
    })
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const rawBody = Object.freeze({ model: 'gpt-4.1', stream: false, messages: [{ role: 'user', content: 'hi' }] })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify(rawBody),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.object).toBe('chat.completion')
    expect(injectedGatewayHandler).toHaveBeenCalledTimes(1)
    expect(injectedGatewayHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'plus',
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
        executionSessionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    )
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('fails closed with 503 when stream is false and gateway handler returns null data', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    setV1ChatCompletionsGatewayHandlerForTests(async () =>
      Object.freeze({
        success: true,
        data: null,
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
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
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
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
        'content-length': VALID_JSON_CONTENT_LENGTH,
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

  test('returns sanitized 503 when default gateway collector content exceeds max bound', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(createSupplierAccount('cliproxy_sidecar'))
    mocks.createSupplierRepository.mockReturnValue(repository)
    mocks.createMockSupplierConnector.mockReturnValue(
      Object.freeze({
        executeStreamingRequest: async function* () {
          yield Object.freeze({
            type: 'first_token' as const,
            occurredAt: '2026-04-25T00:00:00.000Z',
            upstreamRequestId: 'mock-upstream-request',
          })
          yield Object.freeze({
            type: 'chunk' as const,
            occurredAt: '2026-04-25T00:00:00.001Z',
            delta: 'a'.repeat(32_000),
          })
          yield Object.freeze({
            type: 'chunk' as const,
            occurredAt: '2026-04-25T00:00:00.002Z',
            delta: 'b'.repeat(32_000),
          })
          yield Object.freeze({
            type: 'chunk' as const,
            occurredAt: '2026-04-25T00:00:00.003Z',
            delta: 'c'.repeat(32_000),
          })
          yield Object.freeze({
            type: 'chunk' as const,
            occurredAt: '2026-04-25T00:00:00.004Z',
            delta: 'd'.repeat(32_000),
          })
          yield Object.freeze({
            type: 'chunk' as const,
            occurredAt: '2026-04-25T00:00:00.005Z',
            delta: 'e'.repeat(32_000),
          })
          yield Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-25T00:00:00.010Z' })
        },
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(repository.completeGatewayRequest).not.toHaveBeenCalled()
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns sanitized 503 when non-stream formatted content exceeds max bound', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-4.1',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    setV1ChatCompletionsGatewayHandlerForTests(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta', delta: 'a'.repeat(131_073) }),
            Object.freeze({ type: 'done' }),
          ]),
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('eak_valid')
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns sanitized 503 and emits unavailable telemetry when loadConfig throws and does not allocate pool', async () => {
    const thrownSentinel = 'sensitive config failure eak_valid'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      mocks.loadConfig.mockImplementation(() => {
        throw new Error(thrownSentinel)
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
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
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'error',
          event: 'api_v1_chat_completions_unavailable',
          metadata: Object.freeze({ stage: 'request' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      expect(JSON.stringify(mocks.createStructuredLog.mock.calls)).not.toContain(thrownSentinel)
      expect(JSON.stringify(stderrSpy.mock.calls)).not.toContain(thrownSentinel)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('returns sanitized 503 and emits unavailable telemetry when pool creation throws and does not call pool.end', async () => {
    const thrownSentinel = 'sensitive pool failure eak_valid'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      mocks.createDatabasePool.mockImplementation(() => {
        throw new Error(thrownSentinel)
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
        },
        body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('eak_valid')
      expect(mocks.poolEnd).not.toHaveBeenCalled()
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'error',
          event: 'api_v1_chat_completions_unavailable',
          metadata: Object.freeze({ stage: 'request' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      expect(JSON.stringify(mocks.createStructuredLog.mock.calls)).not.toContain(thrownSentinel)
      expect(JSON.stringify(stderrSpy.mock.calls)).not.toContain(thrownSentinel)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('returns sanitized 503 and emits unavailable telemetry when withDatabaseClient throws and closes pool', async () => {
    const thrownSentinel = 'sensitive db bootstrap failure eak_valid'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
      mocks.withDatabaseClient.mockImplementation(async () => {
        throw new Error(thrownSentinel)
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
        },
        body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('eak_valid')
      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'error',
          event: 'api_v1_chat_completions_unavailable',
          metadata: Object.freeze({ stage: 'request' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      expect(JSON.stringify(mocks.createStructuredLog.mock.calls)).not.toContain(thrownSentinel)
      expect(JSON.stringify(stderrSpy.mock.calls)).not.toContain(thrownSentinel)
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('returns strict JSON 503 when unavailable telemetry createStructuredLog throws on request stage', async () => {
    const thrownSentinel = 'unavailable-telemetry-create-structured-log-thrown'
    mocks.createStructuredLog.mockImplementation(() => {
      throw new Error(thrownSentinel)
    })
    mocks.loadConfig.mockImplementation(() => {
      throw new Error('sensitive config failure eak_valid')
    })

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const contentType = response.headers.get('content-type') ?? ''
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as unknown

    expect(response.status).toBe(503)
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(contentType).toContain('application/json')
    expect(contentType).not.toContain('text/event-stream')
    expect(body).toStrictEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(bodyText).not.toContain('data: ')
    expect(bodyText).not.toContain('[DONE]')
    expect(bodyText).not.toContain('eak_valid')
    expect(bodyText).not.toContain(thrownSentinel)
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.poolEnd).not.toHaveBeenCalled()
  })

  test('returns strict JSON 503 when unavailable telemetry stderr write throws on request stage', async () => {
    const thrownSentinel = 'unavailable-telemetry-stderr-write-thrown'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error(thrownSentinel)
    })

    try {
      mocks.loadConfig.mockImplementation(() => {
        throw new Error('sensitive config failure eak_valid')
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
        },
        body: JSON.stringify({ model: 'gpt-4.1', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const contentType = response.headers.get('content-type') ?? ''
      const bodyText = await response.text()
      const body = JSON.parse(bodyText) as unknown

      expect(response.status).toBe(503)
      expect(response.headers.get('www-authenticate')).toBeNull()
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')
      expect(body).toStrictEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(bodyText).not.toContain('data: ')
      expect(bodyText).not.toContain('[DONE]')
      expect(bodyText).not.toContain('eak_valid')
      expect(bodyText).not.toContain(thrownSentinel)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'error',
          event: 'api_v1_chat_completions_unavailable',
          metadata: Object.freeze({ stage: 'request' }),
        }),
      )
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.poolEnd).not.toHaveBeenCalled()
    } finally {
      stderrSpy.mockRestore()
    }
  })

  test('keeps primary response when cleanup telemetry createStructuredLog throws after pool.end failure', async () => {
    const thrownSentinel = 'cleanup-telemetry-create-structured-log-thrown'
    mocks.createStructuredLog.mockImplementation(() => {
      throw new Error(thrownSentinel)
    })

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
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
    })

    const response = await POST(request)
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as unknown

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(response.headers.get('content-type') ?? '').toContain('application/json')
    expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream')
    expect(body).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    expect(bodyText).not.toContain('eak_valid')
    expect(bodyText).not.toContain(thrownSentinel)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('keeps primary response and emits cleanup telemetry when pool.end throws after DB-backed path', async () => {
    const thrownSentinel = 'sensitive pool close failure eak_valid'
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

    try {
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
      mocks.poolEnd.mockRejectedValueOnce(new Error(thrownSentinel))

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
        },
        body: JSON.stringify({ model: 'gpt-4.1', messages: [{ role: 'user', content: 'hi' }] }),
      })

      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
      expect(JSON.stringify(body)).not.toContain('eak_valid')
      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
      expect(mocks.createStructuredLog).toHaveBeenCalledWith(
        Object.freeze({
          level: 'warn',
          event: 'api_v1_chat_completions_pool_cleanup_failed',
          metadata: Object.freeze({ stage: 'pool_end' }),
        }),
      )
      expect(stderrSpy).toHaveBeenCalledWith('structured-log\n')
      expect(JSON.stringify(mocks.createStructuredLog.mock.calls)).not.toContain(thrownSentinel)
      expect(JSON.stringify(stderrSpy.mock.calls)).not.toContain(thrownSentinel)
    } finally {
      stderrSpy.mockRestore()
    }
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
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: '   ',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const injectedGatewayHandler = vi.fn(async () => Object.freeze({ success: true, data: null }))
    setV1ChatCompletionsGatewayHandlerForTests(injectedGatewayHandler)

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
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

  test('default handler sanitizes to 503 when supplier account is missing or mismatched', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )

    const repository = createRepositoryMock(null)
    mocks.createSupplierRepository.mockReturnValue(repository)

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
        'content-length': VALID_JSON_CONTENT_LENGTH,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }),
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
      const handler = vi.fn(async () => Object.freeze({ success: true, data: null }))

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
              selectedTier: 'plus',
            }),
          ),
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer eak_valid',
          'content-type': 'application/json',
          'content-length': VALID_JSON_CONTENT_LENGTH,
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
