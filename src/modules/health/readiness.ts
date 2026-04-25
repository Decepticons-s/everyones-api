import { loadConfig } from '@/config/env'

import { checkDatabase, checkRedis } from './dependencies'
import { combineHealthChecks, type CombinedHealth } from './health'

export async function getReadiness(): Promise<CombinedHealth> {
  const config = loadConfig()
  const dependencies = await Promise.all([checkDatabase(config.databaseUrl), checkRedis(config.redisUrl)])

  return combineHealthChecks(dependencies)
}
