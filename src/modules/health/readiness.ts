import { loadConfig } from '@/config/env'

import { classifySupplierConnectorReadiness } from '@/modules/connector/supplier-connector-runtime'

import { checkDatabase, checkRedis } from './dependencies'
import { combineHealthChecks, type CombinedHealth } from './health'

function isSidecarLaunchReady(sidecarReadiness: ReturnType<typeof classifySupplierConnectorReadiness>): boolean {
  return sidecarReadiness === 'mock_fallback_allowed' || sidecarReadiness === 'sidecar_configured'
}

export async function getReadiness(): Promise<CombinedHealth> {
  const config = loadConfig()
  const dependencies = await Promise.all([checkDatabase(config.databaseUrl), checkRedis(config.redisUrl)])

  const baseReadiness = combineHealthChecks(dependencies)
  const sidecarReadiness = classifySupplierConnectorReadiness(config)
  const status = baseReadiness.status === 'degraded' || !isSidecarLaunchReady(sidecarReadiness) ? 'degraded' : 'ready'

  return Object.freeze({
    status,
    dependencies: baseReadiness.dependencies,
    supplierConnector: Object.freeze({
      sidecarReadiness,
    }),
  })
}
