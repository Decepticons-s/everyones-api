import { describe, expect, test } from 'vitest'

import { combineHealthChecks, type DependencyHealth } from '@/modules/health/health'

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
      { name: 'redis', status: 'down', message: 'connection refused' },
    ]

    expect(combineHealthChecks(dependencies)).toEqual({ status: 'degraded', dependencies })
  })
})
