import { describe, expect, test } from 'vitest'

import { combineHealthChecks, toPublicCombinedHealth, type CombinedHealth, type DependencyHealth } from '@/modules/health/health'

describe('health checks', () => {
  test('reports ready when all dependencies are up', () => {
    const dependencies: DependencyHealth[] = [
      { name: 'database', status: 'up' },
      { name: 'redis', status: 'up' },
    ]

    expect(combineHealthChecks(dependencies)).toEqual({ status: 'ready', dependencies })
  })

  test('reports degraded when Redis is unavailable', () => {
    const dependencies: DependencyHealth[] = [
      { name: 'database', status: 'up' },
      { name: 'redis', status: 'down', message: 'database_unavailable' },
    ]

    expect(combineHealthChecks(dependencies)).toEqual({ status: 'degraded', dependencies })
  })

  test('preserves internal dependency messages while preserving status semantics', () => {
    const dependencies: DependencyHealth[] = [
      { name: 'database', status: 'down', message: 'database_unavailable' },
      { name: 'redis', status: 'down', message: 'connection refused: redis://secret@localhost' },
      { name: 'redis', status: 'up' },
    ]

    expect(combineHealthChecks(dependencies)).toEqual({
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'down', message: 'database_unavailable' },
        { name: 'redis', status: 'down', message: 'connection refused: redis://secret@localhost' },
        { name: 'redis', status: 'up' },
      ],
    })
  })

  test('toPublicCombinedHealth sanitizes dependency messages and preserves supplier connector', () => {
    const health: CombinedHealth = {
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'down', message: 'database_unavailable' },
        { name: 'redis', status: 'down', message: 'ECONNREFUSED redis://token@127.0.0.1:6379' },
      ],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    }

    expect(toPublicCombinedHealth(health)).toEqual({
      status: 'degraded',
      dependencies: [
        { name: 'database', status: 'down', message: 'database_unavailable' },
        { name: 'redis', status: 'down', message: 'dependency_unavailable' },
      ],
      supplierConnector: { sidecarReadiness: 'mock_fallback_allowed' },
    })
  })
})
