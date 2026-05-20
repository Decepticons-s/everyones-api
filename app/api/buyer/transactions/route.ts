import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createBillingRepository, type BuyerTransactionsResult } from '@/modules/billing/billing-repository'
import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { loadConfig, type AppConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { verifyGatewayBuyerApiKey } from '@/modules/gateway/gateway-buyer-api-key-verifier'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: BuyerTransactionsResult }>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
const MAX_PRESENTED_KEY_LENGTH = 256
const PRESENTED_KEY_PATTERN = /^eak_[A-Za-z0-9_-]+$/
const BUYER_TRANSACTIONS_ROUTE_LIMIT_WINDOW_MS = 60_000
const BUYER_TRANSACTIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW = 20
const BUYER_TRANSACTIONS_ROUTE_GLOBAL_MAX_REQUESTS_PER_WINDOW = 600
const BUYER_TRANSACTIONS_ROUTE_TOKEN_PRESENT_KEY = 'buyer-transactions:token-present:global'
const BUYER_TRANSACTIONS_ROUTE_TOKEN_KEY_PREFIX = 'buyer-transactions:token:'
const BUYER_TRANSACTIONS_ROUTE_SESSION_KEY_PREFIX = 'buyer-transactions:session:'
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Authorization, Cookie' })

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(
    Object.freeze({ success: false, data: null, error }),
    status === 401
      ? { status, headers: Object.freeze({ ...PRIVATE_NO_STORE_HEADERS, 'www-authenticate': BEARER_AUTH_CHALLENGE }) }
      : { status, headers: PRIVATE_NO_STORE_HEADERS },
  )
}

function createSuccessResponse(data: BuyerTransactionsResult): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function parseBearerToken(authorizationHeader: string | null): string | null {
  if (authorizationHeader === null) {
    return null
  }

  const match = /^Bearer +(\S+)$/i.exec(authorizationHeader)
  if (!match) {
    return null
  }

  const token = match[1]
  return token && token.trim().length > 0 ? token : null
}

function isReasonablePresentedKey(value: string): boolean {
  if (!value.startsWith('eak_')) {
    return false
  }

  if (value.length > MAX_PRESENTED_KEY_LENGTH) {
    return false
  }

  return PRESENTED_KEY_PATTERN.test(value)
}

function getSessionBuyerUserId(request: NextRequest): string | null {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (!session.userId || !session.roles.includes('buyer')) {
    return null
  }

  return session.userId
}

async function verifyBearerBuyer(repository: BuyerApiKeyRepository, presentedKey: string): Promise<string | null> {
  let keyPrefix: string

  try {
    keyPrefix = createBuyerApiKeyDisplayPrefix(presentedKey)
  } catch {
    return null
  }

  const verificationRecord = await repository.findActiveForVerificationByPrefix(keyPrefix)
  if (!verificationRecord) {
    return null
  }

  const keyVerificationResult = await verifyGatewayBuyerApiKey({
    presentedKey,
    storedHash: verificationRecord.keyHash,
  })

  return keyVerificationResult.ok ? verificationRecord.buyerUserId : null
}

function getBearerRateLimitKey(presentedKey: string): string {
  return `${BUYER_TRANSACTIONS_ROUTE_TOKEN_KEY_PREFIX}${createHash('sha256').update(presentedKey).digest('hex')}`
}

function getSessionRateLimitKey(buyerUserId: string): string {
  return `${BUYER_TRANSACTIONS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(buyerUserId).digest('hex')}`
}

async function shouldAllowRateLimitKey(
  config: AppConfig,
  key: string,
  maxRequestsPerWindow: number,
  stage: 'session' | 'token_present' | 'token',
): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key,
      windowMs: BUYER_TRANSACTIONS_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_buyer_transactions_rate_limiter_unavailable', Object.freeze({ stage, errorName: getErrorName(error) }))
    return false
  }
}

function writeStructuredRouteLog(level: 'warn' | 'error', event: string, metadata: Readonly<Record<string, unknown>>): void {
  const line = createStructuredLog({ level, event, metadata })
  process.stderr.write(`${line}\n`)
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'non_error'
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sessionBuyerUserId = getSessionBuyerUserId(request)
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (!sessionBuyerUserId && (presentedKey === null || !isReasonablePresentedKey(presentedKey))) {
    return createFailureResponse(401, 'unauthorized')
  }

  let config: AppConfig

  try {
    config = loadConfig()
  } catch (error) {
    writeStructuredRouteLog('error', 'api_buyer_transactions_config_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (sessionBuyerUserId && !(await shouldAllowRateLimitKey(config, getSessionRateLimitKey(sessionBuyerUserId), BUYER_TRANSACTIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW, 'session'))) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!sessionBuyerUserId && presentedKey !== null) {
    if (!(await shouldAllowRateLimitKey(config, BUYER_TRANSACTIONS_ROUTE_TOKEN_PRESENT_KEY, BUYER_TRANSACTIONS_ROUTE_GLOBAL_MAX_REQUESTS_PER_WINDOW, 'token_present'))) {
      return createFailureResponse(429, 'rate_limited')
    }

    if (!(await shouldAllowRateLimitKey(config, getBearerRateLimitKey(presentedKey), BUYER_TRANSACTIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW, 'token'))) {
      return createFailureResponse(429, 'rate_limited')
    }
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      let buyerUserId = sessionBuyerUserId

      if (!buyerUserId) {
        const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
        buyerUserId = await verifyBearerBuyer(buyerApiKeyRepository, presentedKey ?? '')

        if (!buyerUserId) {
          return createFailureResponse(401, 'unauthorized')
        }
      }

      const billingRepository = createBillingRepository(client)
      const transactions = await billingRepository.listBuyerTransactions(buyerUserId)
      return createSuccessResponse(transactions)
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_buyer_transactions_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_buyer_transactions_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
}

export function resetBuyerTransactionsRateLimitStateForTests(): void {
  return undefined
}
