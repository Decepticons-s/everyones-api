import { describe, expect, test, vi } from 'vitest'

vi.mock('@/modules/health/readiness', () => ({
  getReadiness: vi.fn(async () => ({
    status: 'degraded',
    dependencies: [{ name: 'redis', status: 'down', message: 'connection refused' }],
    supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
  })),
}))

import { GET } from '../../app/api/ready/route'

describe('ready API', () => {
  test('returns readiness status and degraded HTTP code', async () => {
    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({
      status: 'degraded',
      dependencies: [{ name: 'redis', status: 'down', message: 'dependency_unavailable' }],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    })
  })
})
