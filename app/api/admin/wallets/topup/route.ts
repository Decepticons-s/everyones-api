import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createBillingRepository } from '@/modules/billing/billing-repository'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import {
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
} from '@/modules/admin/admin-manual-route-rate-limit-config'
import { resolveAdminSession } from '@/modules/admin/admin-session'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: Readonly<{ balanceUsdCents: number }> }>

const MAX_TOP_UP_USD_CENTS = 10_000_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADMIN_TOP_UP_UNAUTHORIZED_FALLBACK_KEY = 'admin-wallet-topup:unauthorized:fallback'
const ADMIN_TOP_UP_AUTHORIZED_GLOBAL_KEY = 'admin-wallet-topup:authorized:global'
const ADMIN_TOP_UP_AUTHORIZED_SESSION_PREFIX = 'admin-wallet-topup:authorized:session:'
const adminTopUpUnauthorizedRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS)
const adminTopUpAuthorizedRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG)
const adminTopUpAuthorizedGlobalRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG)

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function getAdminSessionRateLimitKey(adminUserId: string): string {
  return `${ADMIN_TOP_UP_AUTHORIZED_SESSION_PREFIX}${createHash('sha256').update(adminUserId).digest('hex')}`
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    if (!adminTopUpUnauthorizedRateLimiter.shouldAllowByKey(ADMIN_TOP_UP_UNAUTHORIZED_FALLBACK_KEY)) {
      return createFailureResponse(429, 'rate_limited')
    }

    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  let parsedBody: unknown

  try {
    parsedBody = await request.json()
  } catch {
    return createFailureResponse(400, 'invalid_request')
  }

  if (!isPlainObject(parsedBody)) {
    return createFailureResponse(400, 'invalid_request')
  }

  const buyerUserId = parsedBody['buyerUserId']
  const amountUsdCents = parsedBody['amountUsdCents']

  if (typeof buyerUserId !== 'string' || !UUID_PATTERN.test(buyerUserId)) {
    return createFailureResponse(400, 'invalid_buyer_user_id')
  }

  if (typeof amountUsdCents !== 'number' || !Number.isInteger(amountUsdCents) || amountUsdCents <= 0 || amountUsdCents > MAX_TOP_UP_USD_CENTS) {
    return createFailureResponse(400, 'invalid_amount')
  }

  if (!adminTopUpAuthorizedGlobalRateLimiter.shouldAllowByKey(ADMIN_TOP_UP_AUTHORIZED_GLOBAL_KEY)) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!adminTopUpAuthorizedRateLimiter.shouldAllowByKey(getAdminSessionRateLimitKey(sessionResult.adminUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const billingRepository = createBillingRepository(client)

      try {
        const balanceAfter = await billingRepository.adminTopUp({ buyerUserId, amountUsdCents })

        return NextResponse.json(
          Object.freeze({ success: true, data: Object.freeze({ balanceUsdCents: balanceAfter }) }) satisfies ApiSuccess,
          { status: 200 },
        )
      } catch (error: unknown) {
        if (error instanceof Error && error.message === 'buyer_wallet_not_found') {
          return createFailureResponse(404, 'buyer_wallet_not_found')
        }

        throw error
      }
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

export function resetAdminWalletTopUpRateLimitStateForTests(): void {
  adminTopUpUnauthorizedRateLimiter.reset()
  adminTopUpAuthorizedRateLimiter.reset()
  adminTopUpAuthorizedGlobalRateLimiter.reset()
}
