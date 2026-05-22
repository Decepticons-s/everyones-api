import { createHash } from 'node:crypto'

import type { AppConfig } from '@/config/env'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

type BuyerApiKeyRateLimitOperation = 'read' | 'write'

const BUYER_API_KEYS_ROUTE_LIMIT_WINDOW_MS = 60_000
const BUYER_API_KEYS_ROUTE_READ_MAX_REQUESTS_PER_WINDOW = 30
const BUYER_API_KEYS_ROUTE_WRITE_MAX_REQUESTS_PER_WINDOW = 10
const BUYER_API_KEYS_ROUTE_READ_SESSION_KEY_PREFIX = 'buyer-api-keys:read:session:'
const BUYER_API_KEYS_ROUTE_WRITE_SESSION_KEY_PREFIX = 'buyer-api-keys:write:session:'

export async function shouldAllowBuyerApiKeyManagementRequest(
  config: AppConfig,
  buyerUserId: string,
  operation: BuyerApiKeyRateLimitOperation,
): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSessionRateLimitKey(buyerUserId, operation),
      windowMs: BUYER_API_KEYS_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: getMaxRequestsPerWindow(operation),
    })
  } catch (error) {
    const shouldAllowWithoutRedis = config.nodeEnv === 'development'
    writeStructuredRouteLog('warn', 'api_buyer_api_keys_rate_limiter_unavailable', Object.freeze({
      operation,
      errorName: getErrorName(error),
      failOpen: shouldAllowWithoutRedis,
    }))
    return shouldAllowWithoutRedis
  }
}

function getSessionRateLimitKey(buyerUserId: string, operation: BuyerApiKeyRateLimitOperation): string {
  const prefix = operation === 'read' ? BUYER_API_KEYS_ROUTE_READ_SESSION_KEY_PREFIX : BUYER_API_KEYS_ROUTE_WRITE_SESSION_KEY_PREFIX
  return `${prefix}${createHash('sha256').update(buyerUserId).digest('hex')}`
}

function getMaxRequestsPerWindow(operation: BuyerApiKeyRateLimitOperation): number {
  return operation === 'read' ? BUYER_API_KEYS_ROUTE_READ_MAX_REQUESTS_PER_WINDOW : BUYER_API_KEYS_ROUTE_WRITE_MAX_REQUESTS_PER_WINDOW
}

function writeStructuredRouteLog(level: 'warn', event: string, metadata: Readonly<Record<string, unknown>>): void {
  process.stderr.write(`${createStructuredLog(Object.freeze({ level, event, metadata }))}\n`)
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError'
}
