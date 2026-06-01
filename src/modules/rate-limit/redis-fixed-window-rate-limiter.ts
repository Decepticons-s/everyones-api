import Redis from 'ioredis'

export type RedisFixedWindowRateLimitInput = Readonly<{
  redisUrl: string
  key: string
  windowMs: number
  maxRequestsPerWindow: number
  createRedisClient?: (redisUrl: string) => RedisFixedWindowRateLimitClient
}>

type RedisFixedWindowRateLimitClient = Readonly<{
  connect: () => Promise<unknown>
  eval: (script: string, keyCount: number, key: string, windowMs: string) => Promise<unknown>
  disconnect: () => unknown
}>

const REDIS_RATE_LIMIT_TIMEOUT_MS = 5_000

const FIXED_WINDOW_INCREMENT_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if current then
  local count = redis.call('INCR', KEYS[1])
  if redis.call('PTTL', KEYS[1]) < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
  end
  return count
end
redis.call('SET', KEYS[1], 1, 'PX', ARGV[1])
return 1
`

export async function checkRedisFixedWindowRateLimit(input: RedisFixedWindowRateLimitInput): Promise<boolean> {
  if (!Number.isSafeInteger(input.windowMs) || input.windowMs < 1 || !Number.isSafeInteger(input.maxRequestsPerWindow) || input.maxRequestsPerWindow < 1) {
    throw new Error('redis_rate_limiter_invalid_configuration')
  }

  const createRedisClient = input.createRedisClient ?? createDefaultRedisClient
  const redis = createRedisClient(input.redisUrl)

  try {
    await redis.connect()
    const count = toSafeRedisCount(await redis.eval(FIXED_WINDOW_INCREMENT_SCRIPT, 1, input.key, String(input.windowMs)))
    return count <= input.maxRequestsPerWindow
  } finally {
    redis.disconnect()
  }
}

function toSafeRedisCount(value: unknown): number {
  const count = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN

  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error('redis_rate_limiter_invalid_count')
  }

  return count
}

function createDefaultRedisClient(redisUrl: string): RedisFixedWindowRateLimitClient {
  const redis = new Redis(redisUrl, {
    commandTimeout: REDIS_RATE_LIMIT_TIMEOUT_MS,
    connectTimeout: REDIS_RATE_LIMIT_TIMEOUT_MS,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
  })
  redis.on('error', () => undefined)

  return Object.freeze({
    connect: async () => redis.connect(),
    eval: async (script, keyCount, key, windowMs) => redis.eval(script, keyCount, key, windowMs),
    disconnect: () => redis.disconnect(),
  })
}
