import type { AppConfig } from '@/config/env'

import { describe, expect, test, vi } from 'vitest'

const { loadConfigMock } = vi.hoisted(() => ({
  loadConfigMock: vi.fn<() => AppConfig>(() => ({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar: null,
  })),
}))

vi.mock('@/config/env', () => ({
  loadConfig: loadConfigMock,
}))

vi.mock('@/modules/health/dependencies', () => ({
  checkDatabase: vi.fn(async () => ({ name: 'database', status: 'up' })),
  checkRedis: vi.fn(async () => ({ name: 'redis', status: 'up' })),
}))

import { getReadiness } from '@/modules/health/readiness'

describe('readiness', () => {
  test('combines configured database and Redis checks', async () => {
    loadConfigMock.mockReturnValueOnce({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: null,
    })

    await expect(getReadiness()).resolves.toEqual({
      status: 'ready',
      dependencies: [
        { name: 'database', status: 'up' },
        { name: 'redis', status: 'up' },
      ],
      supplierConnector: {
        sidecarReadiness: 'mock_fallback_allowed',
      },
    })
  })

  test('returns degraded when sidecar is required but not launch-ready', async () => {
    loadConfigMock.mockReturnValueOnce({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'production',
      cliproxySidecar: null,
    })

    await expect(getReadiness()).resolves.toEqual({
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'up' },
        { name: 'redis', status: 'up' },
      ],
      supplierConnector: {
        sidecarReadiness: 'sidecar_config_missing_fail_closed',
      },
    })
  })
})
