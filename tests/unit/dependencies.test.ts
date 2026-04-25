import { describe, expect, test, vi } from 'vitest'

const poolEnd = vi.fn()
const poolQuery = vi.fn()
const redisConnect = vi.fn()
const redisPing = vi.fn()
const redisDisconnect = vi.fn()

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: () => ({ query: poolQuery, end: poolEnd }),
}))

vi.mock('ioredis', () => ({
  default: vi.fn(function RedisMock() {
    return { connect: redisConnect, ping: redisPing, disconnect: redisDisconnect }
  }),
}))

import { checkDatabase, checkRedis } from '@/modules/health/dependencies'

describe('dependency checks', () => {
  test('reports database up and closes pool', async () => {
    poolQuery.mockResolvedValueOnce({ rows: [{ value: 1 }] })

    await expect(checkDatabase('postgres://test')).resolves.toEqual({ name: 'database', status: 'up' })
    expect(poolEnd).toHaveBeenCalledOnce()
  })

  test('reports database down with safe message', async () => {
    poolQuery.mockRejectedValueOnce(new Error('connection refused'))

    await expect(checkDatabase('postgres://test')).resolves.toEqual({
      name: 'database',
      status: 'down',
      message: 'database_unavailable',
    })
  })

  test('reports Redis up and disconnects', async () => {
    redisConnect.mockResolvedValueOnce(undefined)
    redisPing.mockResolvedValueOnce('PONG')

    await expect(checkRedis('redis://test')).resolves.toEqual({ name: 'redis', status: 'up' })
    expect(redisDisconnect).toHaveBeenCalled()
  })

  test('reports Redis down with safe message', async () => {
    redisConnect.mockRejectedValueOnce(new Error('internal host detail'))

    await expect(checkRedis('redis://test')).resolves.toEqual({
      name: 'redis',
      status: 'down',
      message: 'redis_unavailable',
    })
  })
})
