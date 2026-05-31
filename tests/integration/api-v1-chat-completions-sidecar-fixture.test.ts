import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { AppConfig } from '@/config/env'
import type { SupplierConnectorType } from '@/modules/connector/supplier-connector'
import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'

import { createSidecarFixtureServer, type SidecarFixtureServer } from './helpers/sidecar-fixture-server'

const VALID_CONTENT_LENGTH_HEADER = '1048576'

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

vi.mock('@/modules/connector/cliproxy-sidecar-connector', async () => {
  const actual = await vi.importActual<typeof import('@/modules/connector/cliproxy-sidecar-connector')>(
    '@/modules/connector/cliproxy-sidecar-connector',
  )

  return {
    ...actual,
    createCLIProxySidecarConnector: (...args: Parameters<typeof actual.createCLIProxySidecarConnector>) => {
      mocks.createCLIProxySidecarConnector(...args)
      return actual.createCLIProxySidecarConnector(...args)
    },
  }
})

import {
  POST,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
} from '../../app/api/v1/chat/completions/route'

type SupplierAccountLookup = Awaited<ReturnType<SupplierRepository['findSupplierAccountById']>>

function createSupplierAccount(connectorType: SupplierConnectorType): NonNullable<SupplierAccountLookup> {
  return Object.freeze({
    id: 'supplier-account-id',
    connectorSessionId: 'connector-session-id',
    supplierUserId: 'supplier-user-id',
    provider: 'openai',
    planTier: null,
    accountLabel: 'fixture-account',
    connectorType,
    authId: 'auth-id',
    connectorAccountRef: 'fixture-connector-account-ref',
    encryptedCredentialRef: null,
    routeWeight: 100,
    status: 'active',
    healthState: 'healthy',
    lastHealthCheckAt: null,
    lastTokenRefreshAt: null,
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: null,
    createdAt: '2026-04-28T00:00:00.000Z',
    updatedAt: '2026-04-28T00:00:00.000Z',
    disabledAt: null,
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

function createConfig(fixture: SidecarFixtureServer): AppConfig {
  return Object.freeze({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar: Object.freeze({
      baseUrl: fixture.baseUrl,
      timeoutMs: 1_000,
      authorizationUrlAllowlist: Object.freeze([fixture.authorizationAllowlistEntry]),
    }),
  })
}

describe('api v1 chat completions sidecar fixture integration', () => {
  let fixture: SidecarFixtureServer | null = null

  beforeEach(async () => {
    fixture = await createSidecarFixtureServer()

    mocks.loadConfig.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createGatewayBuyerKeyDbAuthService.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.createMockSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()
    mocks.poolEnd.mockClear()

    resetV1ChatCompletionsRouteStateForTests()

    mocks.loadConfig.mockReturnValue(createConfig(fixture))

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

    mocks.createSupplierRepository.mockReturnValue(createRepositoryMock(createSupplierAccount('cliproxy_sidecar')))

    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
  })

  afterEach(async () => {
    if (fixture !== null) {
      await fixture.stop()
      fixture = null
    }
  })

  test('routes non-stream request through sidecar connector and returns OpenAI-compatible JSON', async () => {
    if (fixture === null) {
      throw new Error('fixture_not_initialized')
    }

    fixture.setMode('success')

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_fixture',
        'content-type': 'application/json',
        'content-length': VALID_CONTENT_LENGTH_HEADER,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'say hi' }] }),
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
            message: Object.freeze({ role: 'assistant', content: 'hello sidecar' }),
            finish_reason: 'stop',
          }),
        ]),
        usage: Object.freeze({
          prompt_tokens: 5,
          completion_tokens: 2,
          total_tokens: 7,
        }),
      }),
    )
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createMockSupplierConnector).not.toHaveBeenCalled()
    expect(fixture.getStreamRequestCount()).toBe(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('routes gateway streaming to configured cpa-router base while keeping sidecar management base separate', async () => {
    if (fixture === null) {
      throw new Error('fixture_not_initialized')
    }

    fixture.setMode('success')
    const baseConfig = createConfig(fixture)
    const sidecarConfig = baseConfig.cliproxySidecar
    if (sidecarConfig === null) {
      throw new Error('sidecar_config_not_initialized')
    }
    mocks.loadConfig.mockReturnValue(
      Object.freeze({
        ...baseConfig,
        cliproxySidecar: Object.freeze({
          ...sidecarConfig,
          baseUrl: 'http://127.0.0.1:9',
          bearerToken: 'synthetic-sidecar-management-token',
          streamingBaseUrl: fixture.baseUrl,
          streamingBearerToken: 'synthetic-cpa-router-token',
        }),
      }),
    )

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_fixture_cpa_router',
        'content-type': 'application/json',
        'content-length': VALID_CONTENT_LENGTH_HEADER,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'say hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.choices[0].message.content).toBe('hello sidecar')
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledWith({
      config: expect.objectContaining({
        baseUrl: 'http://127.0.0.1:9',
        bearerToken: 'synthetic-sidecar-management-token',
        streamingBaseUrl: fixture.baseUrl,
        streamingBearerToken: 'synthetic-cpa-router-token',
      }),
    })
    expect(fixture.getStreamRequestCount()).toBe(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('routes stream=true through sidecar connector and returns OpenAI-compatible SSE', async () => {
    if (fixture === null) {
      throw new Error('fixture_not_initialized')
    }

    fixture.setMode('success')

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_fixture',
        'content-type': 'application/json',
        'content-length': VALID_CONTENT_LENGTH_HEADER,
      },
      body: JSON.stringify({ model: 'gpt-5.5', stream: true, messages: [{ role: 'user', content: 'say hi' }] }),
    })

    const response = await POST(request)
    const bodyText = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(bodyText).toContain('data: [DONE]')
    expect(bodyText).toContain('"object":"chat.completion.chunk"')
    expect(bodyText).toContain('"content":"hello "')
    expect(bodyText).toContain('"content":"sidecar"')
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createMockSupplierConnector).not.toHaveBeenCalled()
    expect(fixture.getStreamRequestCount()).toBe(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })

  test('returns generic 503 when sidecar fixture sends malformed stream and does not leak raw content', async () => {
    if (fixture === null) {
      throw new Error('fixture_not_initialized')
    }

    fixture.setMode('malformed')

    const request = new NextRequest('http://localhost/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer eak_fixture',
        'content-type': 'application/json',
        'content-length': VALID_CONTENT_LENGTH_HEADER,
      },
      body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'say hi' }] }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(JSON.stringify(body)).not.toContain('fixture_non_secret_sentinel_should_not_leak')
    expect(JSON.stringify(body)).not.toContain('this is not json')
    expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(mocks.createMockSupplierConnector).not.toHaveBeenCalled()
    expect(fixture.getStreamRequestCount()).toBe(1)
    expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
  })
})
