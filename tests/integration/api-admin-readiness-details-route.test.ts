import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { CombinedHealth } from '@/modules/health/health'

const sessionSecret = 'e'.repeat(32)
const adminUserId = '10000000-0000-4000-8000-000000000951'

const readyHealth: CombinedHealth = Object.freeze({
  status: 'ready',
  dependencies: Object.freeze([
    Object.freeze({ name: 'database', status: 'up' }),
    Object.freeze({ name: 'redis', status: 'up' }),
  ]),
  supplierConnector: Object.freeze({ sidecarReadiness: 'sidecar_configured' }),
})

const degradedHealth: CombinedHealth = Object.freeze({
  status: 'degraded',
  dependencies: Object.freeze([
    Object.freeze({ name: 'database', status: 'down', message: 'database credential sentinel' }),
    Object.freeze({ name: 'redis', status: 'up' }),
  ]),
  supplierConnector: Object.freeze({ sidecarReadiness: 'sidecar_config_missing_fail_closed' }),
})

const mocks = vi.hoisted(() => ({
  getReadiness: vi.fn(),
}))

vi.mock('@/modules/health/readiness', () => ({
  getReadiness: mocks.getReadiness,
}))

import { GET, resetAdminReadinessDetailsRateLimitStateForTests } from '../../app/api/admin/readiness-details/route'

function createAdminRequest(roles: readonly ('admin' | 'buyer' | 'supplier')[] = ['admin'], userId: string | null = adminUserId): NextRequest {
  const cookieValue = createSessionCookieValue(roles, sessionSecret, userId)
  return new NextRequest('http://localhost/api/admin/readiness-details', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
  })
}

describe('GET /api/admin/readiness-details', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    resetAdminReadinessDetailsRateLimitStateForTests()
    mocks.getReadiness.mockReset()
    mocks.getReadiness.mockResolvedValue(readyHealth)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('returns safe readiness details for a valid admin session', async () => {
    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(body).toEqual({
      success: true,
      data: {
        status: 'ready',
        dependencies: [
          { name: 'database', status: 'up', message: null },
          { name: 'redis', status: 'up', message: null },
        ],
        supplierConnector: { sidecarReadiness: 'sidecar_configured' },
      },
    })
    expect(mocks.getReadiness).toHaveBeenCalledWith()
  })

  test('returns degraded readiness details without leaking raw dependency messages', async () => {
    mocks.getReadiness.mockResolvedValueOnce(degradedHealth)

    const response = await GET(createAdminRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      success: true,
      data: {
        status: 'degraded',
        dependencies: [
          { name: 'database', status: 'down', message: 'dependency_unavailable' },
          { name: 'redis', status: 'up', message: null },
        ],
        supplierConnector: { sidecarReadiness: 'sidecar_config_missing_fail_closed' },
      },
    })
    expect(JSON.stringify(body)).not.toContain('credential sentinel')
  })

  test('rejects unauthenticated requests before readiness checks', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/readiness-details'))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthenticated' })
    expect(mocks.getReadiness).not.toHaveBeenCalled()
  })

  test('rejects non-admin sessions before readiness checks', async () => {
    const response = await GET(createAdminRequest(['buyer']))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toEqual({ success: false, data: null, error: 'admin_role_required' })
    expect(mocks.getReadiness).not.toHaveBeenCalled()
  })

  test('rate limits admin readiness reads before readiness checks', async () => {
    const request = createAdminRequest()

    for (let requestCount = 0; requestCount < 30; requestCount += 1) {
      const response = await GET(request)
      expect(response.status).toBe(200)
    }

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.getReadiness).toHaveBeenCalledTimes(30)
  })

  test('fails closed when readiness checks throw', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.getReadiness.mockRejectedValueOnce(new Error('readiness credential sentinel'))

    try {
      const response = await GET(createAdminRequest())
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
      expect(JSON.stringify(body)).not.toContain('credential sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_admin_readiness_details_upstream_unavailable'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
