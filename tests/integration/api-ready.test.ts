import { describe, expect, test, vi } from 'vitest'

const { getReadinessMock } = vi.hoisted(() => ({
  getReadinessMock: vi.fn(),
}))

vi.mock('@/modules/health/readiness', () => ({
  getReadiness: getReadinessMock,
}))

import { GET } from '../../app/api/ready/route'

describe('ready API', () => {
  test('returns high-level degraded status without dependency or connector internals', async () => {
    getReadinessMock.mockResolvedValueOnce({
      status: 'degraded',
      dependencies: [{ name: 'redis', status: 'down', message: 'connection refused' }],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    })

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ status: 'degraded' })
    expect(body).not.toHaveProperty('dependencies')
    expect(body).not.toHaveProperty('supplierConnector')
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
    expect(body).toEqual({ status: 'degraded' })
    expect(body).not.toHaveProperty('dependencies')
    expect(body).not.toHaveProperty('supplierConnector')
  })

  test('fails closed with public degraded status when readiness checks throw', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    getReadinessMock.mockRejectedValueOnce(new Error('DATABASE_URL=postgres://secret-sentinel'))

    try {
      const response = await GET()
      const body = await response.json()

      expect(response.status).toBe(503)
      expect(body).toEqual({ status: 'degraded' })
      expect(JSON.stringify(body)).not.toContain('secret-sentinel')
      expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('api_ready_unavailable'))
      expect(stderrWrite).toHaveBeenCalledWith(expect.not.stringContaining('secret-sentinel'))
    } finally {
      stderrWrite.mockRestore()
    }
  })
})
