import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig, type AppConfig } from '@/config/env'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { toSupplierAccountView } from '@/modules/suppliers/supplier-service'
import type { SupplierAccountView } from '@/modules/suppliers/supplier-types'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: readonly SupplierAccountView[] }>
type AdminSessionResult =
  | Readonly<{ ok: true; adminUserId: string }>
  | Readonly<{ ok: false; status: 401 | 403; error: string }>

const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_LIMIT_WINDOW_MS = 60_000
const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_MAX_REQUESTS_PER_WINDOW = 20
const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_SESSION_KEY_PREFIX = 'admin-supplier-accounts:session:'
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
    writeStructuredRouteLog('error', 'api_admin_supplier_accounts_config_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowAdminSupplierAccountsRead(config, sessionResult.adminUserId))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createSupplierRepository(client)
      const accounts = await repository.listAdminSupplierAccounts()
      return createSuccessResponse(Object.freeze(accounts.map(toSupplierAccountView)))
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_supplier_accounts_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_admin_supplier_accounts_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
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

async function shouldAllowAdminSupplierAccountsRead(config: AppConfig, adminUserId: string): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSessionRateLimitKey(adminUserId),
      windowMs: ADMIN_SUPPLIER_ACCOUNTS_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: ADMIN_SUPPLIER_ACCOUNTS_ROUTE_MAX_REQUESTS_PER_WINDOW,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_accounts_rate_limiter_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return false
  }
}

function getSessionRateLimitKey(adminUserId: string): string {
  return `${ADMIN_SUPPLIER_ACCOUNTS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(adminUserId).digest('hex')}`
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: readonly SupplierAccountView[]): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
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
