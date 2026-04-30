import { describe, expect, test, vi } from 'vitest'

const { getReadinessMock } = vi.hoisted(() => ({
  getReadinessMock: vi.fn(),
}))

vi.mock('@/modules/health/readiness', () => ({
  getReadiness: getReadinessMock,
}))

import { GET } from '../../app/api/ready/route'

describe('ready API', () => {
  test('returns readiness status and degraded HTTP code when a dependency is down', async () => {
    getReadinessMock.mockResolvedValueOnce({
      status: 'degraded',
      dependencies: [{ name: 'redis', status: 'down', message: 'connection refused' }],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    })

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({
      status: 'degraded',
      dependencies: [{ name: 'redis', status: 'down', message: 'dependency_unavailable' }],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    })
  })

  test('returns degraded HTTP code when sidecar is required but misconfigured', async () => {
    getReadinessMock.mockResolvedValueOnce({
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'up' },
        { name: 'redis', status: 'up' },
      ],
      supplierConnector: { sidecarReadiness: 'sidecar_config_missing_fail_closed' },
    })

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'up' },
        { name: 'redis', status: 'up' },
      ],
      supplierConnector: { sidecarReadiness: 'sidecar_config_missing_fail_closed' },
    })
  })
})
