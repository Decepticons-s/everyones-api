import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig, type AppConfig } from '@/config/env'
import { resolveAdminSession } from '@/modules/admin/admin-session'
import { ADMIN_USER_LIST_LIMIT, createAdminUserRepository, type AdminUserView } from '@/modules/admin/admin-user-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly AdminUserView[]; meta: Readonly<{ limit: number }> }>

const ADMIN_USERS_ROUTE_LIMIT_WINDOW_MS = 60_000
const ADMIN_USERS_ROUTE_MAX_REQUESTS_PER_WINDOW = 20
const ADMIN_USERS_ROUTE_SESSION_KEY_PREFIX = 'admin-users:session:'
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
    writeStructuredRouteLog('error', 'api_admin_users_config_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowAdminUsersRead(config, sessionResult.adminUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createAdminUserRepository(client)
      const users = await repository.listRegisteredUsers()
      return createSuccessResponse(users)
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_users_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_admin_users_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
}

async function shouldAllowAdminUsersRead(config: AppConfig, adminUserId: string): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSessionRateLimitKey(adminUserId),
      windowMs: ADMIN_USERS_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: ADMIN_USERS_ROUTE_MAX_REQUESTS_PER_WINDOW,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_admin_users_rate_limiter_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return false
  }
}

function getSessionRateLimitKey(adminUserId: string): string {
  return `${ADMIN_USERS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(adminUserId).digest('hex')}`
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: readonly AdminUserView[]): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data, meta: Object.freeze({ limit: ADMIN_USER_LIST_LIMIT }) }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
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
