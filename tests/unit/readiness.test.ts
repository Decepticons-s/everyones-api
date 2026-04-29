import { describe, expect, test, vi } from 'vitest'

vi.mock('@/config/env', () => ({
  loadConfig: () => ({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar: null,
  }),
}))

vi.mock('@/modules/health/dependencies', () => ({
  checkDatabase: vi.fn(async () => ({ name: 'database', status: 'up' })),
  checkRedis: vi.fn(async () => ({ name: 'redis', status: 'up' })),
}))

import { getReadiness } from '@/modules/health/readiness'

describe('readiness', () => {
  test('combines configured database and Redis checks', async () => {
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
})
