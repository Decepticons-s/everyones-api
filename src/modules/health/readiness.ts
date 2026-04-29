import { loadConfig } from '@/config/env'

import { classifySupplierConnectorReadiness } from '@/modules/connector/supplier-connector-runtime'

import { checkDatabase, checkRedis } from './dependencies'
import { combineHealthChecks, type CombinedHealth } from './health'

export async function getReadiness(): Promise<CombinedHealth> {
  const config = loadConfig()
  const dependencies = await Promise.all([checkDatabase(config.databaseUrl), checkRedis(config.redisUrl)])

  const baseReadiness = combineHealthChecks(dependencies)

  return Object.freeze({
    ...baseReadiness,
    supplierConnector: Object.freeze({
      sidecarReadiness: classifySupplierConnectorReadiness(config),
    }),
  })
}
