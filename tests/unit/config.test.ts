import { describe, expect, test } from 'vitest'

import { loadConfig } from '@/config/env'

describe('environment config', () => {
  test('loads required values into an immutable config object', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/everyones_api',
      REDIS_URL: 'redis://localhost:6379',
      AUTH_SESSION_SECRET: 'a'.repeat(32),
      NODE_ENV: 'test',
    })

    expect(config.databaseUrl).toBe('postgres://postgres:postgres@localhost:5432/everyones_api')
    expect(config.redisUrl).toBe('redis://localhost:6379')
    expect(Object.isFrozen(config)).toBe(true)
  })

  test('fails fast when required values are missing', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/Invalid environment configuration/)
  })
})
