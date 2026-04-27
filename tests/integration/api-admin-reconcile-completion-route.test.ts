import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  reconcileConnectionCompletionBySessionId: vi.fn(),
  createDatabasePool: vi.fn(),
  withDatabaseClient: vi.fn(),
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
      reconcileConnectionCompletionBySessionId: mocks.reconcileConnectionCompletionBySessionId,
    }),
  ),
}))

vi.mock('@/modules/connector/unavailable-supplier-connector', () => ({
  createUnavailableSupplierConnector: vi.fn(() => Object.freeze({})),
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: vi.fn(() => Object.freeze({})),
}))

import { POST, resetAdminManualReconcileRateLimitStateForTests } from '../../app/api/admin/supplier-connector-sessions/reconcile-completion/route'

describe('admin reconcile completion API route', () => {
  beforeEach(() => {
    mocks.reconcileConnectionCompletionBySessionId.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()

    mocks.createDatabasePool.mockReturnValue({
      end: vi.fn(async () => undefined),
    })

    mocks.withDatabaseClient.mockImplementation(async (pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      void pool
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    vi.stubEnv('ADMIN_TRIGGER_TOKEN', 'expected-token')
    resetAdminManualReconcileRateLimitStateForTests()
  })

  test('returns unauthorized for missing authorization, emits sanitized audit, and does not allocate DB resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
      expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining('admin_manual_completion_reconcile'))
      expect(stdoutWrite).toHaveBeenCalledWith(expect.stringContaining('unauthorized'))
      expect(JSON.stringify(stdoutWrite.mock.calls)).not.toContain('expected-token')
      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns unauthorized when ADMIN_TRIGGER_TOKEN is missing and does not allocate DB resources', async () => {
    vi.stubEnv('ADMIN_TRIGGER_TOKEN', '')

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns rate_limited after repeated unauthorized requests and does not allocate DB resources', async () => {
    const buildRequest = () =>
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          authorization: 'Bearer wrong-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
      })

    expect((await POST(buildRequest())).status).toBe(401)
    expect((await POST(buildRequest())).status).toBe(401)
    expect((await POST(buildRequest())).status).toBe(401)

    const fourthResponse = await POST(buildRequest())
    const fourthBody = await fourthResponse.json()

    expect(fourthResponse.status).toBe(429)
    expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for malformed JSON and does not call supplier service', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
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
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for unknown body keys and does not call supplier service', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for invalid connectorSessionId and does not call supplier service', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: 'not-a-uuid' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns rate_limited before DB allocation after exceeding authorized route limit', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
        id: 'supplier-account-1',
        supplierUserId: 'supplier-user-1',
        provider: 'openai',
        accountLabel: 'OpenAI Account',
        connectorType: 'cliproxy_sidecar',
        status: 'connected',
        healthState: 'unknown',
        lastHealthCheckAt: null,
        lastTokenRefreshAt: null,
        cooldownUntil: null,
        failureCountRecent: 0,
        latencyEwmaMs: null,
        createdAt: '2026-04-26T00:00:00.000Z',
        updatedAt: '2026-04-26T00:00:00.000Z',
        disabledAt: null,
      },
    })

    const buildRequest = (index: number) =>
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          authorization: index % 2 === 0 ? 'bearer   expected-token' : 'Bearer expected-token',
          'content-type': 'application/json',
          'x-forwarded-for': `198.51.100.${index}`,
        },
        body: JSON.stringify({ connectorSessionId: `40000000-0000-0000-0000-${String(index).padStart(12, '0')}` }),
      })

    for (let index = 1; index <= 30; index += 1) {
      const response = await POST(buildRequest(index))
      expect(response.status).toBe(200)
    }

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()

    const limitedResponse = await POST(buildRequest(31))
    const limitedBody = await limitedResponse.json()

    expect(limitedResponse.status).toBe(429)
    expect(limitedBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(30)
  })

  test('returns rate_limited after exceeding allowed requests for the same connectorSessionId', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
        id: 'supplier-account-1',
        supplierUserId: 'supplier-user-1',
        provider: 'openai',
        accountLabel: 'OpenAI Account',
        connectorType: 'cliproxy_sidecar',
        status: 'connected',
        healthState: 'unknown',
        lastHealthCheckAt: null,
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
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          authorization: 'Bearer expected-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
      })

    const firstResponse = await POST(buildRequest())
    expect(firstResponse.status).toBe(200)

    const secondResponse = await POST(buildRequest())
    expect(secondResponse.status).toBe(200)

    const thirdResponse = await POST(buildRequest())
    expect(thirdResponse.status).toBe(200)

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()

    const fourthResponse = await POST(buildRequest())
    const fourthBody = await fourthResponse.json()

    expect(fourthResponse.status).toBe(429)
    expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(3)
  })

  test('returns safe success envelope when authorization and payload are valid', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
        id: 'supplier-account-1',
        supplierUserId: 'supplier-user-1',
        provider: 'openai',
        accountLabel: 'OpenAI Account',
        connectorType: 'cliproxy_sidecar',
        status: 'connected',
        healthState: 'unknown',
        lastHealthCheckAt: null,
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

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: 'supplier-account-1',
        },
      },
      error: null,
    })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('should-never-leak')

    expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledWith({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
  })
})
