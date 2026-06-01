import { describe, expect, test, vi } from 'vitest'

import {
  readHostedStorageSmokeEnv,
  runHostedStorageSmoke,
  sanitizeHostedStorageSmokeError,
  type HostedStorageSmokeRedisClient,
} from '../../scripts/hosted-storage-smoke'

describe('hosted storage smoke', () => {
  test('reads the required database URL and prefers REDIS_URL over KV_URL', () => {
    const env = readHostedStorageSmokeEnv({
      DATABASE_URL: 'postgres://db.example.com/app',
      REDIS_URL: 'rediss://redis.example.com/0',
      KV_URL: 'rediss://kv.example.com/0',
      KV_REST_API_URL: 'https://redis.example.com',
      KV_REST_API_TOKEN: 'rest-token',
    })

    expect(env).toEqual({
      databaseUrl: 'postgres://db.example.com/app',
      redisUrl: 'rediss://redis.example.com/0',
      upstashRestUrl: 'https://redis.example.com',
      upstashRestToken: 'rest-token',
    })
  })

  test('falls back to KV_URL for Vercel Upstash marketplace envs', () => {
    const env = readHostedStorageSmokeEnv({
      DATABASE_URL: 'postgres://db.example.com/app',
      KV_URL: 'rediss://kv.example.com/0',
    })

    expect(env.redisUrl).toBe('rediss://kv.example.com/0')
  })

  test('fails fast when hosted storage env is incomplete', () => {
    expect(() => readHostedStorageSmokeEnv({ REDIS_URL: 'rediss://redis.example.com/0' })).toThrow(/DATABASE_URL/)
    expect(() => readHostedStorageSmokeEnv({ DATABASE_URL: 'postgres://db.example.com/app' })).toThrow(/REDIS_URL or KV_URL/)
    expect(() =>
      readHostedStorageSmokeEnv({
        DATABASE_URL: 'postgres://db.example.com/app',
        REDIS_URL: 'rediss://redis.example.com/0',
        KV_REST_API_URL: 'https://redis.example.com',
      }),
    ).toThrow(/KV_REST_API_TOKEN/)
  })

  test('checks hosted Postgres and Redis over TCP without returning secret values', async () => {
    const calls: string[] = []
    const redisClient: HostedStorageSmokeRedisClient = {
      connect: vi.fn(async () => undefined),
      ping: vi.fn(async () => 'PONG'),
      set: vi.fn(async (key, value, mode, ttlMs) => {
        calls.push(`set:${key}:${value}:${mode}:${ttlMs}`)
        return 'OK'
      }),
      get: vi.fn(async (key) => {
        calls.push(`get:${key}`)
        return 'ok'
      }),
      del: vi.fn(async (key) => {
        calls.push(`del:${key}`)
        return 1
      }),
      disconnect: vi.fn(() => undefined),
    }

    const result = await runHostedStorageSmoke({
      env: {
        databaseUrl: 'postgres://secret-user:secret-pass@db.example.com/app',
        redisUrl: 'rediss://secret-token@redis.example.com/0',
      },
      checkPostgres: vi.fn(async () => ({
        pendingMigrationCount: 0,
        activeModelCount: 4,
      })),
      createRedisClient: vi.fn(() => redisClient),
      createSmokeKey: () => 'test-smoke-key',
    })

    expect(result).toEqual({
      status: 'ok',
      checks: [
        {
          name: 'neon-postgres',
          status: 'ok',
          pendingMigrationCount: 0,
          activeModelCount: 4,
        },
        {
          name: 'upstash-redis',
          status: 'ok',
          mode: 'tcp',
          ping: 'PONG',
          writeReadDelete: true,
        },
      ],
      nextStep: 'Run gateway preflight and buyer smoke against the same production environment.',
    })
    expect(calls).toEqual([
      'set:test-smoke-key:ok:PX:60000',
      'get:test-smoke-key',
      'del:test-smoke-key',
    ])
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  test('prefers Upstash REST verification when marketplace REST envs exist', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = input.toString()
      calls.push(`${init?.method ?? 'GET'} ${url} ${String(new Headers(init?.headers).get('authorization'))}`)
      if (url === 'https://redis.example.com/ping') {
        return jsonResponse({ result: 'PONG' })
      }
      if (url === 'https://redis.example.com/set/test-smoke-key/ok?EX=60') {
        return jsonResponse({ result: 'OK' })
      }
      if (url === 'https://redis.example.com/get/test-smoke-key') {
        return jsonResponse({ result: 'ok' })
      }
      if (url === 'https://redis.example.com/del/test-smoke-key') {
        return jsonResponse({ result: 1 })
      }
      throw new Error(`unexpected url ${url}`)
    })

    const result = await runHostedStorageSmoke({
      env: {
        databaseUrl: 'postgres://secret-user:secret-pass@db.example.com/app',
        redisUrl: 'rediss://secret-token@redis.example.com/0',
        upstashRestUrl: 'https://redis.example.com',
        upstashRestToken: 'rest-secret-token',
      },
      checkPostgres: vi.fn(async () => ({
        pendingMigrationCount: 0,
        activeModelCount: 4,
      })),
      fetch: fetchMock as typeof fetch,
      createSmokeKey: () => 'test-smoke-key',
    })

    expect(result.checks[1]).toEqual({
      name: 'upstash-redis',
      status: 'ok',
      mode: 'rest',
      ping: 'PONG',
      writeReadDelete: true,
    })
    expect(calls).toEqual([
      'GET https://redis.example.com/ping Bearer rest-secret-token',
      'POST https://redis.example.com/set/test-smoke-key/ok?EX=60 Bearer rest-secret-token',
      'GET https://redis.example.com/get/test-smoke-key Bearer rest-secret-token',
      'POST https://redis.example.com/del/test-smoke-key Bearer rest-secret-token',
    ])
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  test('cleans up Redis when readback fails', async () => {
    const redisClient: HostedStorageSmokeRedisClient = {
      connect: vi.fn(async () => undefined),
      ping: vi.fn(async () => 'PONG'),
      set: vi.fn(async () => 'OK'),
      get: vi.fn(async () => 'wrong'),
      del: vi.fn(async () => 1),
      disconnect: vi.fn(() => undefined),
    }

    await expect(runHostedStorageSmoke({
      env: {
        databaseUrl: 'postgres://db.example.com/app',
        redisUrl: 'rediss://redis.example.com/0',
      },
      checkPostgres: vi.fn(async () => ({
        pendingMigrationCount: 0,
        activeModelCount: 4,
      })),
      createRedisClient: vi.fn(() => redisClient),
      createSmokeKey: () => 'test-smoke-key',
    })).rejects.toThrow(/hosted_storage_redis_readback_mismatch/)

    expect(redisClient.del).toHaveBeenCalledWith('test-smoke-key')
    expect(redisClient.disconnect).toHaveBeenCalled()
  })

  test('redacts database and redis URLs from errors', () => {
    const error = sanitizeHostedStorageSmokeError(
      new Error('failed postgres://user:pass@db.example.com/app and rediss://token@redis.example.com/0 with rest-token'),
      ['postgres://user:pass@db.example.com/app', 'rediss://token@redis.example.com/0', 'rest-token'],
    )

    expect(error.message).toBe('failed [REDACTED] and [REDACTED] with [REDACTED]')
  })
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
