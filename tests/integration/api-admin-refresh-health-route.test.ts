import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  refreshHealthByAccountId: vi.fn(),
  createDatabasePool: vi.fn(),
  withDatabaseClient: vi.fn(),
  createUnavailableSupplierConnector: vi.fn(),
  createCLIProxySidecarConnector: vi.fn(),
}))

vi.mock('@/config/env', () => ({
  loadConfig: vi.fn(() => ({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar: null,
  })),
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: mocks.createDatabasePool,
  withDatabaseClient: mocks.withDatabaseClient,
}))

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: vi.fn(() => Object.freeze({})),
}))

vi.mock('@/modules/suppliers/supplier-service', () => ({
  createSupplierService: vi.fn(() =>
    Object.freeze({
      refreshHealthByAccountId: mocks.refreshHealthByAccountId,
    }),
  ),
}))

vi.mock('@/modules/connector/unavailable-supplier-connector', () => ({
  createUnavailableSupplierConnector: mocks.createUnavailableSupplierConnector,
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: mocks.createCLIProxySidecarConnector,
}))

import { POST, resetAdminManualHealthRefreshRateLimitStateForTests } from '../../app/api/admin/supplier-accounts/refresh-health/route'

describe('admin refresh health API route', () => {
  beforeEach(() => {
    mocks.refreshHealthByAccountId.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createUnavailableSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()

    mocks.createDatabasePool.mockReturnValue({
      end: vi.fn(async () => undefined),
    })

    mocks.createUnavailableSupplierConnector.mockReturnValue(Object.freeze({}))
    mocks.createCLIProxySidecarConnector.mockReturnValue(Object.freeze({}))

    mocks.withDatabaseClient.mockImplementation(async (pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      void pool
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    vi.stubEnv('ADMIN_TRIGGER_TOKEN', 'expected-token')
    resetAdminManualHealthRefreshRateLimitStateForTests()
  })

  test('returns unauthorized for missing authorization, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const routeAuditEntries = stdoutOutput
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .flatMap((line) => {
          try {
            const parsed = JSON.parse(line) as Readonly<{
              event?: string
              metadata?: Readonly<{
                result?: string
                errorCode?: string
              }>
            }>

            return parsed.event === 'admin_manual_health_refresh' ? [parsed] : []
          } catch {
            return []
          }
        })

      expect(routeAuditEntries).toHaveLength(1)
      expect(routeAuditEntries[0]).toMatchObject({
        event: 'admin_manual_health_refresh',
        metadata: {
          result: 'unauthorized',
          errorCode: 'unauthorized',
        },
      })

      const normalizedRouteAuditEntry = JSON.stringify(routeAuditEntries[0]).toLowerCase()
      expect(normalizedRouteAuditEntry).not.toContain('expected-token')
      expect(normalizedRouteAuditEntry).not.toContain('authorization')
      expect(normalizedRouteAuditEntry).not.toContain('bearer')
      expect(normalizedRouteAuditEntry).not.toContain('token')
      expect(normalizedRouteAuditEntry).not.toContain('connectoraccountref')
      expect(normalizedRouteAuditEntry).not.toContain('credential')

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns unauthorized when ADMIN_TRIGGER_TOKEN is missing and does not allocate DB resources', async () => {
    vi.stubEnv('ADMIN_TRIGGER_TOKEN', '')

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for malformed JSON and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: '{',
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for unknown body keys and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for invalid supplierAccountId and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: 'not-a-uuid' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns rate_limited after exceeding allowed requests for the same supplierAccountId', async () => {
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()

    mocks.refreshHealthByAccountId.mockResolvedValue({
      account: {
        id: '40000000-0000-0000-0000-000000000101',
        supplierUserId: '50000000-0000-0000-0000-000000000201',
        provider: 'openai',
        accountLabel: 'OpenAI Account',
        connectorType: 'cliproxy_sidecar',
        status: 'active',
        healthState: 'healthy',
        lastHealthCheckAt: '2026-04-26T00:00:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
        failureCountRecent: 0,
        latencyEwmaMs: null,
        createdAt: '2026-04-26T00:00:00.000Z',
        updatedAt: '2026-04-26T00:00:00.000Z',
        disabledAt: null,
      },
    })

    const buildRequest = () =>
      new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
        method: 'POST',
        headers: {
          authorization: 'Bearer expected-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
      })

    const firstResponse = await POST(buildRequest())
    expect(firstResponse.status).toBe(200)

    const secondResponse = await POST(buildRequest())
    expect(secondResponse.status).toBe(200)

    const thirdResponse = await POST(buildRequest())
    expect(thirdResponse.status).toBe(200)

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(3)
    expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(3)

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()
    mocks.createUnavailableSupplierConnector.mockClear()
    mocks.createCLIProxySidecarConnector.mockClear()

    const fourthResponse = await POST(buildRequest())
    const fourthBody = await fourthResponse.json()

    expect(fourthResponse.status).toBe(429)
    expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).toHaveBeenCalledTimes(3)
  })

  test('returns safe success envelope when authorization and payload are valid', async () => {
    mocks.refreshHealthByAccountId.mockResolvedValue({
      account: {
        id: '40000000-0000-0000-0000-000000000101',
        supplierUserId: '50000000-0000-0000-0000-000000000201',
        provider: 'openai',
        accountLabel: 'OpenAI Account',
        connectorType: 'cliproxy_sidecar',
        status: 'active',
        healthState: 'healthy',
        lastHealthCheckAt: '2026-04-26T00:00:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
        failureCountRecent: 0,
        latencyEwmaMs: null,
        createdAt: '2026-04-26T00:00:00.000Z',
        updatedAt: '2026-04-26T00:00:00.000Z',
        disabledAt: null,
      },
      connectorAccountRef: 'should-never-leak',
    })

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
        },
      },
      error: null,
    })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('should-never-leak')

    expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
  })
})
