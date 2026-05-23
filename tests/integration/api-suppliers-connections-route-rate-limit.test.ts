import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { DatabaseClient } from '@/modules/database/postgres'

const sessionSecret = 'd'.repeat(32)
const supplierUserId = '10000000-0000-4000-8000-000000000921'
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

function createJsonPostRequest(pathname: string, body: Readonly<Record<string, unknown>>): NextRequest {
  return new NextRequest(`http://localhost${pathname}`, {
    method: 'POST',
    headers: {
      cookie: createSupplierCookieHeader(),
      'content-type': 'application/json',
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
  })

  test('fails complete closed when the rate limiter is unavailable without leaking private input', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const connectorSessionRef = 'private-session-ref-token-sentinel'
    mocks.checkRedisFixedWindowRateLimit.mockRejectedValueOnce(new Error(`redis unavailable ${connectorSessionRef}`))
    const request = createJsonPostRequest('/api/suppliers/connections/complete', { provider: 'openai', connectorSessionRef })

    try {
      const response = await completeConnection(request)
      const body = await response.json()
      const serializedBody = JSON.stringify(body)
      const serializedLogs = stderrWrite.mock.calls.map((call) => String(call[0])).join('\n')

      expect(response.status).toBe(429)
      expect(body).toEqual({ error: 'rate_limited' })
      expect(serializedBody).not.toContain(connectorSessionRef)
      expect(serializedLogs).toContain('api_suppliers_connections_rate_limiter_unavailable')
      expect(serializedLogs).not.toContain(connectorSessionRef)
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.createSupplierConnectorContext).not.toHaveBeenCalled()
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
