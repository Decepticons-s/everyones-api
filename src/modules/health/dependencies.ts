import Redis from 'ioredis'

import { createDatabasePool } from '@/modules/database/postgres'

import type { DependencyHealth } from './health'

export async function checkDatabase(databaseUrl: string): Promise<DependencyHealth> {
  const pool = createDatabasePool(databaseUrl)

  try {
    await pool.query('SELECT 1')
    return { name: 'database', status: 'up' }
  } catch {
    return { name: 'database', status: 'down', message: 'database_unavailable' }
  } finally {
    await pool.end()
  }
}

export async function checkRedis(redisUrl: string): Promise<DependencyHealth> {
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0 })

  try {
    await redis.connect()
    await redis.ping()
    return { name: 'redis', status: 'up' }
  } catch {
    return { name: 'redis', status: 'down', message: 'redis_unavailable' }
  } finally {
    redis.disconnect()
  }
}
