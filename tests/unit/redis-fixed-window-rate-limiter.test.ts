import { describe, expect, test, vi } from 'vitest'

import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

function createRedisClientMock(count: unknown) {
  const client = Object.freeze({
    connect: vi.fn(async () => undefined),
    eval: vi.fn(async () => count),
    disconnect: vi.fn(() => undefined),
  })

  return Object.freeze({
    client,
    createRedisClient: vi.fn(() => client),
  })
}

describe('Redis fixed-window rate limiter', () => {
  test('allows a request under the limit with an atomic increment and expiry script', async () => {
    const { client, createRedisClient } = createRedisClientMock(1)

    const allowed = await checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 60_000,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })

    expect(allowed).toBe(true)
    expect(createRedisClient).toHaveBeenCalledWith('redis://localhost:6379')
    expect(client.connect).toHaveBeenCalledTimes(1)
    expect(client.eval).toHaveBeenCalledWith(expect.stringContaining("redis.call('SET', KEYS[1], 1, 'PX', ARGV[1])"), 1, 'rate-limit:key-a', '60000')
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  test('allows a numeric Redis count returned as a string', async () => {
    const { client, createRedisClient } = createRedisClientMock('2')

    const allowed = await checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 60_000,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })

    expect(allowed).toBe(true)
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  test('denies a request over the limit', async () => {
    const { client, createRedisClient } = createRedisClientMock(4)

    const allowed = await checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 60_000,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })

    expect(allowed).toBe(false)
    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  test('disconnects when Redis eval fails', async () => {
    const client = Object.freeze({
      connect: vi.fn(async () => undefined),
      eval: vi.fn(async () => {
        throw new Error('redis unavailable')
      }),
      disconnect: vi.fn(() => undefined),
    })
    const createRedisClient = vi.fn(() => client)

    await expect(checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 60_000,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })).rejects.toThrow('redis unavailable')

    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  test('throws and disconnects when Redis returns an invalid count', async () => {
    const { client, createRedisClient } = createRedisClientMock(0)

    await expect(checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 60_000,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })).rejects.toThrow('redis_rate_limiter_invalid_count')

    expect(client.disconnect).toHaveBeenCalledTimes(1)
  })

  test('throws before connecting when configuration is invalid', async () => {
    const { client, createRedisClient } = createRedisClientMock(1)

    await expect(checkRedisFixedWindowRateLimit({
      redisUrl: 'redis://localhost:6379',
      key: 'rate-limit:key-a',
      windowMs: 0,
      maxRequestsPerWindow: 3,
      createRedisClient,
    })).rejects.toThrow('redis_rate_limiter_invalid_configuration')

    expect(createRedisClient).not.toHaveBeenCalled()
    expect(client.connect).not.toHaveBeenCalled()
  })
})
