import { beforeEach, describe, expect, test, vi } from 'vitest'

const {
  poolEnd,
  poolQuery,
  redisConnect,
  redisPing,
  redisDisconnect,
  redisOn,
  RedisMock,
} = vi.hoisted(() => ({
  poolEnd: vi.fn(),
  poolQuery: vi.fn(),
  redisConnect: vi.fn(),
  redisPing: vi.fn(),
  redisDisconnect: vi.fn(),
  redisOn: vi.fn(),
  RedisMock: vi.fn(),
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: () => ({ query: poolQuery, end: poolEnd }),
}))

vi.mock('ioredis', () => ({
  default: RedisMock,
}))

import { checkDatabase, checkRedis } from '@/modules/health/dependencies'

describe('dependency checks', () => {
  beforeEach(() => {
    poolEnd.mockClear()
    poolQuery.mockClear()
    redisConnect.mockReset()
    redisPing.mockReset()
    redisDisconnect.mockClear()
    redisOn.mockClear()
    RedisMock.mockClear()
    RedisMock.mockImplementation(function RedisMockImpl() {
      return {
        connect: redisConnect,
        ping: redisPing,
        disconnect: redisDisconnect,
        on: redisOn,
      }
    })
  })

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
    expect(RedisMock).toHaveBeenCalledWith('redis://test', expect.objectContaining({
      commandTimeout: 5_000,
      connectTimeout: 5_000,
      lazyConnect: true,
      maxRetriesPerRequest: 0,
    }))
    expect(redisOn).toHaveBeenCalledWith('error', expect.any(Function))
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
