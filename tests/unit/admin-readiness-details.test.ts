import { describe, expect, test } from 'vitest'

import { toAdminReadinessDetails } from '@/modules/admin/admin-readiness-details'
import type { CombinedHealth } from '@/modules/health/health'

describe('admin readiness details response', () => {
  test('maps readiness into safe operator details without leaking raw dependency messages', () => {
    const readiness: CombinedHealth = Object.freeze({
      status: 'degraded',
      dependencies: Object.freeze([
        Object.freeze({ name: 'database', status: 'down', message: 'database password sentinel' }),
        Object.freeze({ name: 'redis', status: 'up' }),
      ]),
      supplierConnector: Object.freeze({ sidecarReadiness: 'sidecar_config_missing_fail_closed' }),
    })

    const details = toAdminReadinessDetails(readiness)

    expect(details).toEqual(Object.freeze({
      status: 'degraded',
      dependencies: Object.freeze([
        Object.freeze({ name: 'database', status: 'down', message: 'dependency_unavailable' }),
        Object.freeze({ name: 'redis', status: 'up', message: null }),
      ]),
      supplierConnector: Object.freeze({ sidecarReadiness: 'sidecar_config_missing_fail_closed' }),
    }))
    expect(JSON.stringify(details)).not.toContain('password sentinel')
    expect(Object.isFrozen(details)).toBe(true)
    expect(Object.isFrozen(details.dependencies)).toBe(true)
    expect(details.dependencies.every((dependency) => Object.isFrozen(dependency))).toBe(true)
  })

  test('preserves known sanitized dependency messages', () => {
    const readiness: CombinedHealth = Object.freeze({
      status: 'degraded',
      dependencies: Object.freeze([
        Object.freeze({ name: 'database', status: 'down', message: 'database_unavailable' }),
        Object.freeze({ name: 'redis', status: 'down', message: 'redis_unavailable' }),
      ]),
      supplierConnector: Object.freeze({ sidecarReadiness: 'mock_fallback_allowed' }),
    })

    const details = toAdminReadinessDetails(readiness)

    expect(details.dependencies).toEqual(Object.freeze([
      Object.freeze({ name: 'database', status: 'down', message: 'database_unavailable' }),
      Object.freeze({ name: 'redis', status: 'down', message: 'redis_unavailable' }),
    ]))
  })
})
