import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig, type AppConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'
import { createSupplierSessionRepository, type SupplierSessionRecord } from '@/modules/supplier-sessions/supplier-session-repository'
import { resolveSupplierSession } from '@/modules/suppliers/supplier-route-support'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly SupplierSessionRecord[] }>

const SUPPLIER_SESSIONS_ROUTE_LIMIT_WINDOW_MS = 60_000
const SUPPLIER_SESSIONS_ROUTE_MAX_REQUESTS_PER_WINDOW = 20
const SUPPLIER_SESSIONS_ROUTE_SESSION_KEY_PREFIX = 'supplier-sessions:session:'
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: readonly SupplierSessionRecord[]): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function getSessionRateLimitKey(supplierUserId: string): string {
  return `${SUPPLIER_SESSIONS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(supplierUserId).digest('hex')}`
}

async function shouldAllowSupplierSessionsRead(config: AppConfig, supplierUserId: string): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSessionRateLimitKey(supplierUserId),
      windowMs: SUPPLIER_SESSIONS_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: SUPPLIER_SESSIONS_ROUTE_MAX_REQUESTS_PER_WINDOW,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_suppliers_sessions_rate_limiter_unavailable', Object.freeze({ errorName: getErrorName(error) }))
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
  const sessionResult = resolveSupplierSession(request.cookies)

  if (!sessionResult.ok) {
    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  let config: AppConfig

  try {
    config = loadConfig()
  } catch (error) {
    writeStructuredRouteLog('error', 'api_suppliers_sessions_config_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowSupplierSessionsRead(config, sessionResult.session.supplierUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createSupplierSessionRepository(client)
      const sessions = await repository.listRecentSupplierSessions(sessionResult.session.supplierUserId)
      return createSuccessResponse(sessions)
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_suppliers_sessions_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_suppliers_sessions_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
}
