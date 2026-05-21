import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig, type AppConfig } from '@/config/env'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { ADMIN_BUYER_USAGE_LIMIT, createBillingRepository, type AdminBuyerUsageView } from '@/modules/billing/billing-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly AdminBuyerUsageView[]; meta: Readonly<{ limit: number }> }>
type AdminSessionResult =
  | Readonly<{ ok: true; adminUserId: string }>
  | Readonly<{ ok: false; status: 401 | 403; error: string }>

const ADMIN_BUYER_USAGE_ROUTE_LIMIT_WINDOW_MS = 60_000
const ADMIN_BUYER_USAGE_ROUTE_MAX_REQUESTS_PER_WINDOW = 20
const ADMIN_BUYER_USAGE_ROUTE_SESSION_KEY_PREFIX = 'admin-buyer-usage:session:'
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  let config: AppConfig

  try {
    config = loadConfig()
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_buyer_usage_config_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowAdminBuyerUsageRead(config, sessionResult.adminUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createBillingRepository(client)
      const usage = await repository.listAdminBuyerUsage()
      return createSuccessResponse(usage)
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_buyer_usage_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_admin_buyer_usage_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
}

function resolveAdminSession(request: NextRequest): AdminSessionResult {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (session.roles.length === 0 || !session.userId) {
    return Object.freeze({ ok: false as const, status: 401 as const, error: 'unauthenticated' })
  }

  if (!session.roles.includes('admin')) {
    return Object.freeze({ ok: false as const, status: 403 as const, error: 'admin_role_required' })
  }

  return Object.freeze({ ok: true as const, adminUserId: session.userId })
}

async function shouldAllowAdminBuyerUsageRead(config: AppConfig, adminUserId: string): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSessionRateLimitKey(adminUserId),
      windowMs: ADMIN_BUYER_USAGE_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: ADMIN_BUYER_USAGE_ROUTE_MAX_REQUESTS_PER_WINDOW,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_admin_buyer_usage_rate_limiter_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return false
  }
}

function getSessionRateLimitKey(adminUserId: string): string {
  return `${ADMIN_BUYER_USAGE_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(adminUserId).digest('hex')}`
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: readonly AdminBuyerUsageView[]): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data, meta: Object.freeze({ limit: ADMIN_BUYER_USAGE_LIMIT }) }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function writeStructuredRouteLog(level: 'warn' | 'error', event: string, metadata: Readonly<Record<string, unknown>>): void {
  process.stderr.write(`${createStructuredLog(Object.freeze({ level, event, metadata }))}\n`)
}

function getErrorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name
  }

  return 'UnknownError'
}
