import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createBuyerSessionRepository, type BuyerSessionRecord } from '@/modules/buyer-sessions/buyer-session-repository'
import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { verifyGatewayBuyerApiKey } from '@/modules/gateway/gateway-buyer-api-key-verifier'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly BuyerSessionRecord[] }>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
const MAX_PRESENTED_KEY_LENGTH = 256
const PRESENTED_KEY_PATTERN = /^eak_[A-Za-z0-9_-]+$/
const BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS = 60_000
const BUYER_SESSIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW = 20
const BUYER_SESSIONS_ROUTE_GLOBAL_MAX_REQUESTS_PER_WINDOW = 600
const BUYER_SESSIONS_ROUTE_LIMIT_MAX_ENTRIES = 2_000
const BUYER_SESSIONS_ROUTE_TOKEN_PRESENT_KEY = 'buyer-sessions:token-present:global'
const BUYER_SESSIONS_ROUTE_TOKEN_KEY_PREFIX = 'buyer-sessions:token:'
const BUYER_SESSIONS_ROUTE_SESSION_KEY_PREFIX = 'buyer-sessions:session:'

const buyerSessionsRouteSessionRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: BUYER_SESSIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: 5 * BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxEntries: BUYER_SESSIONS_ROUTE_LIMIT_MAX_ENTRIES,
})
const buyerSessionsRouteTokenPresentRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: BUYER_SESSIONS_ROUTE_GLOBAL_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: 5 * BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxEntries: BUYER_SESSIONS_ROUTE_LIMIT_MAX_ENTRIES,
})
const buyerSessionsRouteBearerRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: BUYER_SESSIONS_ROUTE_IDENTITY_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: 5 * BUYER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
  maxEntries: BUYER_SESSIONS_ROUTE_LIMIT_MAX_ENTRIES,
})

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(
    Object.freeze({ success: false, data: null, error }),
    status === 401
      ? { status, headers: Object.freeze({ 'www-authenticate': BEARER_AUTH_CHALLENGE }) }
      : { status },
  )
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
  return `${BUYER_SESSIONS_ROUTE_TOKEN_KEY_PREFIX}${createHash('sha256').update(presentedKey).digest('hex')}`
}

function getSessionRateLimitKey(buyerUserId: string): string {
  return `${BUYER_SESSIONS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(buyerUserId).digest('hex')}`
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sessionBuyerUserId = getSessionBuyerUserId(request)
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (!sessionBuyerUserId && (presentedKey === null || !isReasonablePresentedKey(presentedKey))) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (sessionBuyerUserId && !buyerSessionsRouteSessionRateLimiter.shouldAllowByKey(getSessionRateLimitKey(sessionBuyerUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!sessionBuyerUserId && presentedKey !== null) {
    if (!buyerSessionsRouteTokenPresentRateLimiter.shouldAllowByKey(BUYER_SESSIONS_ROUTE_TOKEN_PRESENT_KEY)) {
      return createFailureResponse(429, 'rate_limited')
    }

    if (!buyerSessionsRouteBearerRateLimiter.shouldAllowByKey(getBearerRateLimitKey(presentedKey))) {
      return createFailureResponse(429, 'rate_limited')
    }
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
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

      const buyerSessionRepository = createBuyerSessionRepository(client)
      const sessions = await buyerSessionRepository.listRecentBuyerSessions(buyerUserId)
      return NextResponse.json(Object.freeze({ success: true, data: sessions }) satisfies ApiSuccess, { status: 200 })
    })
  } catch {
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      // Best-effort cleanup.
    }
  }

  return response
}

export function resetBuyerSessionsRateLimitStateForTests(): void {
  buyerSessionsRouteSessionRateLimiter.reset()
  buyerSessionsRouteTokenPresentRateLimiter.reset()
  buyerSessionsRouteBearerRateLimiter.reset()
}
