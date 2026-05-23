import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'd'.repeat(32)
const supplierUserId = '10000000-0000-4000-8000-000000000921'
const maxSupplierConnectionBodyBytes = 65_536
const privateConnectorSessionRef = 'private-session-ref-token-sentinel'
const databaseClient: DatabaseClient = Object.freeze({
  query: vi.fn(async () => Object.freeze({ rows: [] })),
})

type PoolShape = Readonly<{ end: () => Promise<void> }>

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)
  return {
    loadConfig: vi.fn(() =>
      Object.freeze({
        databaseUrl: 'postgres://ignored-in-test',
        redisUrl: 'redis://ignored-in-test',
        authSessionSecret: 'd'.repeat(32),
        nodeEnv: 'test' as const,
        cliproxySidecar: null,
      }),
    ),
    createDatabasePool: vi.fn<(connectionString: string) => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createSupplierRepository: vi.fn(),
    createSupplierConnectorContext: vi.fn(() => Object.freeze({ connector: Object.freeze({}), authorizationUrlPolicy: Object.freeze({ allowedEntries: Object.freeze([]) }) })),
    createSupplierService: vi.fn(),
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

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: mocks.createSupplierRepository,
}))

vi.mock('@/modules/suppliers/supplier-route-support', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/suppliers/supplier-route-support')>()
  return {
    ...actual,
    createSupplierConnectorContext: mocks.createSupplierConnectorContext,
  }
})

vi.mock('@/modules/suppliers/supplier-service', () => ({
  createSupplierService: mocks.createSupplierService,
}))

vi.mock('@/modules/rate-limit/redis-fixed-window-rate-limiter', () => ({
  checkRedisFixedWindowRateLimit: mocks.checkRedisFixedWindowRateLimit,
}))

import { POST as completeConnection } from '../../app/api/suppliers/connections/complete/route'
import { POST as startConnection } from '../../app/api/suppliers/connections/start/route'

function createSupplierCookieHeader(): string {
  const cookieValue = createSessionCookieValue(['supplier'], sessionSecret, supplierUserId)
  return `${SESSION_COOKIE_NAME}=${cookieValue}`
}

function createJsonPostRequest(pathname: string, body: Readonly<Record<string, unknown>>, headers: HeadersInit = {}): NextRequest {
  return new NextRequest(`http://localhost${pathname}`, {
    method: 'POST',
    headers: {
      cookie: createSupplierCookieHeader(),
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

describe('supplier OAuth connection route rate limits', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    mocks.loadConfig.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.createSupplierConnectorContext.mockClear()
    mocks.createSupplierService.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockReset()
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValue(true)
    mocks.poolEnd.mockClear()
    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      return await callback(databaseClient)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns 429 and skips database allocation when start is rate limited', async () => {
    mocks.checkRedisFixedWindowRateLimit.mockResolvedValueOnce(false)
    const request = createJsonPostRequest('/api/suppliers/connections/start', { provider: 'openai' })

    const response = await startConnection(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ error: 'rate_limited' })
    expect(mocks.checkRedisFixedWindowRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        redisUrl: 'redis://ignored-in-test',
        key: expect.stringMatching(/^supplier-connections:session:/),
        windowMs: 60_000,
        maxRequestsPerWindow: 8,
      }),
    )
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
    expect(mocks.createSupplierService).not.toHaveBeenCalled()
  })

  test('fails start closed for oversized declared content length before runtime allocation', async () => {
    const request = createJsonPostRequest(
      '/api/suppliers/connections/start',
      { provider: 'openai' },
      { 'content-length': String(maxSupplierConnectionBodyBytes + 1) },
    )

    const response = await startConnection(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ error: 'invalid_request' })
    expect(mocks.loadConfig).not.toHaveBeenCalled()
    expect(mocks.checkRedisFixedWindowRateLimit).not.toHaveBeenCalled()
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
    expect(mocks.createSupplierService).not.toHaveBeenCalled()
  })

  test('fails start closed for unexpected private body fields before runtime allocation', async () => {
    const privateCallbackUrl = `http://localhost:1455/auth/callback?code=${privateConnectorSessionRef}&state=state-sentinel`
    const request = createJsonPostRequest('/api/suppliers/connections/start', {
      provider: 'openai',
      callbackUrl: privateCallbackUrl,
    })

    const response = await startConnection(request)
    const body = await response.json()
    const serializedBody = JSON.stringify(body)

    expect(response.status).toBe(400)
    expect(body).toEqual({ error: 'invalid_request' })
    expect(serializedBody).not.toContain(privateConnectorSessionRef)
    expect(serializedBody).not.toContain(privateCallbackUrl)
    expect(mocks.loadConfig).not.toHaveBeenCalled()
    expect(mocks.checkRedisFixedWindowRateLimit).not.toHaveBeenCalled()
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
    expect(mocks.createSupplierService).not.toHaveBeenCalled()
  })

  test('fails complete closed for oversized actual body without leaking private input', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const request = createJsonPostRequest('/api/suppliers/connections/complete', {
      provider: 'openai',
      connectorSessionRef: privateConnectorSessionRef,
      ignoredCallbackUrl: `http://localhost:1455/auth/callback?code=${privateConnectorSessionRef}&state=state-sentinel`,
      padding: 'x'.repeat(maxSupplierConnectionBodyBytes),
    })

    try {
      const response = await completeConnection(request)
      const body = await response.json()
      const serializedBody = JSON.stringify(body)
      const serializedLogs = stderrWrite.mock.calls.map((call) => String(call[0])).join('\n')

      expect(response.status).toBe(400)
      expect(body).toEqual({ error: 'invalid_request' })
      expect(serializedBody).not.toContain(privateConnectorSessionRef)
      expect(serializedLogs).not.toContain(privateConnectorSessionRef)
      expect(mocks.loadConfig).not.toHaveBeenCalled()
      expect(mocks.checkRedisFixedWindowRateLimit).not.toHaveBeenCalled()
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
      expect(mocks.createSupplierService).not.toHaveBeenCalled()
    } finally {
      stderrWrite.mockRestore()
    }
  })

  test('fails complete closed when the rate limiter is unavailable without leaking private input', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error(`redis unavailable ${privateConnectorSessionRef}`))
    const request = createJsonPostRequest('/api/suppliers/connections/complete', { provider: 'openai', connectorSessionRef: privateConnectorSessionRef })

    try {
      const response = await completeConnection(request)
      const body = await response.json()
      const serializedBody = JSON.stringify(body)
      const serializedLogs = stderrWrite.mock.calls.map((call) => String(call[0])).join('\n')

      expect(response.status).toBe(429)
      expect(body).toEqual({ error: 'rate_limited' })
      expect(serializedBody).not.toContain(privateConnectorSessionRef)
      expect(serializedLogs).toContain('api_suppliers_connections_rate_limiter_unavailable')
      expect(serializedLogs).not.toContain(privateConnectorSessionRef)
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
      expect(mocks.createSupplierService).not.toHaveBeenCalled()
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
