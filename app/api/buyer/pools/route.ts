import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { verifyGatewayBuyerApiKey } from '@/modules/gateway/gateway-buyer-api-key-verifier'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { createSupplierRepository, type BuyerPoolAvailabilityRecord } from '@/modules/suppliers/supplier-repository'

type BuyerPool = BuyerPoolAvailabilityRecord & Readonly<{ label: string }>
type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly BuyerPool[] }>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
const MAX_PRESENTED_KEY_LENGTH = 256
const PRESENTED_KEY_PATTERN = /^eak_[A-Za-z0-9_-]+$/
const BUYER_POOLS_ROUTE_LIMIT_WINDOW_MS = 60_000
const BUYER_POOLS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW = 20
const BUYER_POOLS_ROUTE_LIMIT_MAX_ENTRIES = 2_000
const BUYER_POOLS_ROUTE_TOKEN_PRESENT_KEY = 'buyer-pools:token-present:global'
const BUYER_POOLS_ROUTE_TOKEN_KEY_PREFIX = 'buyer-pools:token:'
const buyerPoolsRouteTokenPresentRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: BUYER_POOLS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: BUYER_POOLS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: 5 * BUYER_POOLS_ROUTE_LIMIT_WINDOW_MS,
  maxEntries: BUYER_POOLS_ROUTE_LIMIT_MAX_ENTRIES,
})
const buyerPoolsRouteBearerRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: BUYER_POOLS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: BUYER_POOLS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: 5 * BUYER_POOLS_ROUTE_LIMIT_WINDOW_MS,
  maxEntries: BUYER_POOLS_ROUTE_LIMIT_MAX_ENTRIES,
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

function hasBuyerSession(request: NextRequest): boolean {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())
  return Boolean(session.userId && session.roles.includes('buyer'))
}

async function isVerifiedBearerBuyer(repository: BuyerApiKeyRepository, presentedKey: string): Promise<boolean> {
  let keyPrefix: string

  try {
    keyPrefix = createBuyerApiKeyDisplayPrefix(presentedKey)
  } catch {
    return false
  }

  const verificationRecord = await repository.findActiveForVerificationByPrefix(keyPrefix)
  if (!verificationRecord) {
    return false
  }

  const keyVerificationResult = await verifyGatewayBuyerApiKey({
    presentedKey,
    storedHash: verificationRecord.keyHash,
  })

  return keyVerificationResult.ok
}

function createBuyerPool(record: BuyerPoolAvailabilityRecord): BuyerPool {
  return Object.freeze({
    ...record,
    label: `${record.tier.charAt(0).toUpperCase()}${record.tier.slice(1)} pool`,
  })
}

function getBearerRateLimitKey(presentedKey: string): string {
  return `${BUYER_POOLS_ROUTE_TOKEN_KEY_PREFIX}${createHash('sha256').update(presentedKey).digest('hex')}`
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const isSessionAuthorized = hasBuyerSession(request)
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (!isSessionAuthorized && (presentedKey === null || !isReasonablePresentedKey(presentedKey))) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (!isSessionAuthorized && presentedKey !== null) {
    if (!buyerPoolsRouteTokenPresentRateLimiter.shouldAllowByKey(BUYER_POOLS_ROUTE_TOKEN_PRESENT_KEY)) {
      return createFailureResponse(429, 'rate_limited')
    }

    if (!buyerPoolsRouteBearerRateLimiter.shouldAllowByKey(getBearerRateLimitKey(presentedKey))) {
      return createFailureResponse(429, 'rate_limited')
    }
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      if (!isSessionAuthorized) {
        const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
        const isBearerAuthorized = await isVerifiedBearerBuyer(buyerApiKeyRepository, presentedKey ?? '')

        if (!isBearerAuthorized) {
          return createFailureResponse(401, 'unauthorized')
        }
      }

      const supplierRepository = createSupplierRepository(client)
      const pools = await supplierRepository.listBuyerPoolAvailability()
      return NextResponse.json(
        Object.freeze({ success: true, data: Object.freeze(pools.map(createBuyerPool)) }) satisfies ApiSuccess,
        { status: 200 },
      )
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

export function resetBuyerPoolsRateLimitStateForTests(): void {
  buyerPoolsRouteTokenPresentRateLimiter.reset()
  buyerPoolsRouteBearerRateLimiter.reset()
}
