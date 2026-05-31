import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import { loadConfig, type AppConfig } from '@/config/env'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { parseAdminManualJsonRequestBody } from '@/modules/admin/admin-manual-request-body'
import {
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
} from '@/modules/admin/admin-manual-route-rate-limit-config'
import { resolveAdminSession } from '@/modules/admin/admin-session'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { toSupplierAccountView } from '@/modules/suppliers/supplier-service'
import type { SupplierAccountRecord, SupplierAccountView } from '@/modules/suppliers/supplier-types'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type AdminSupplierAccountView = SupplierAccountView & Readonly<{ routeWeight: number }>
type ApiSuccess = Readonly<{ success: true; data: readonly AdminSupplierAccountView[] }>
type ApiMutationSuccess = Readonly<{ success: true; data: Readonly<{ account: AdminSupplierAccountView }> }>
type ApiDeleteSuccess = Readonly<{ success: true; data: Readonly<{ supplierAccountId: string }> }>

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PLAN_TIER_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/
const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_LIMIT_WINDOW_MS = 60_000
const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_MAX_REQUESTS_PER_WINDOW = 20
const ADMIN_SUPPLIER_ACCOUNTS_ROUTE_SESSION_KEY_PREFIX = 'admin-supplier-accounts:session:'
const ADMIN_SUPPLIER_ACCOUNT_MANAGEMENT_AUTHORIZED_GLOBAL_KEY = 'admin-supplier-account-management:authorized:global'
const ADMIN_SUPPLIER_ACCOUNT_MANAGEMENT_AUTHORIZED_SESSION_PREFIX = 'admin-supplier-account-management:authorized:session:'
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

const supplierAccountPatchSchema = z.strictObject({
  supplierAccountId: z.string().regex(UUID_PATTERN),
  accountLabel: z.string().trim().min(1).max(120).optional(),
  planTier: z.union([z.string().trim().min(1).max(32).regex(PLAN_TIER_PATTERN), z.null()]).optional(),
  routeWeight: z.number().int().min(1).max(10_000).optional(),
  disabled: z.boolean().optional(),
}).refine(
  (body) =>
    body.accountLabel !== undefined
    || body.planTier !== undefined
    || body.routeWeight !== undefined
    || body.disabled !== undefined,
)

const supplierAccountDeleteSchema = z.strictObject({
  supplierAccountId: z.string().regex(UUID_PATTERN),
})

const adminSupplierAccountManagementAuthorizedRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
)
const adminSupplierAccountManagementAuthorizedGlobalRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
)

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
      return createSuccessResponse(Object.freeze(accounts.map(toAdminSupplierAccountView)))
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

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_delete_unauthorized', Object.freeze({ errorCode: sessionResult.error }))
    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  const parsedRequest = await parseAdminManualJsonRequestBody(request, supplierAccountDeleteSchema)

  if (!parsedRequest.ok) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_delete_invalid_request', Object.freeze({ errorCode: 'invalid_request' }))
    return createFailureResponse(400, 'invalid_request')
  }

  if (!adminSupplierAccountManagementAuthorizedGlobalRateLimiter.shouldAllowByKey(ADMIN_SUPPLIER_ACCOUNT_MANAGEMENT_AUTHORIZED_GLOBAL_KEY)) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_delete_rate_limited', Object.freeze({ result: 'authorized_global' }))
    return createFailureResponse(429, 'rate_limited')
  }

  if (!adminSupplierAccountManagementAuthorizedRateLimiter.shouldAllowByKey(getAdminSupplierAccountManagementSessionRateLimitKey(sessionResult.adminUserId))) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_delete_rate_limited', Object.freeze({ result: 'authorized_session' }))
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const repository = createSupplierRepository(client)

      try {
        const account = await repository.deleteAdminSupplierAccount(parsedRequest.value.supplierAccountId)

        writeStructuredRouteLog('info', 'api_admin_supplier_account_delete_succeeded', Object.freeze({
          supplierAccountId: account.id,
        }))

        return createDeleteSuccessResponse(account.id)
      } catch (error) {
        const mappedError = mapAdminSupplierAccountManagementError(error)

        writeStructuredRouteLog(mappedError.status >= 500 ? 'error' : 'warn', 'api_admin_supplier_account_delete_failed', Object.freeze({
          supplierAccountId: parsedRequest.value.supplierAccountId,
          errorCode: mappedError.error,
        }))

        return createFailureResponse(mappedError.status, mappedError.error)
      }
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_supplier_account_delete_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_admin_supplier_account_delete_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_management_unauthorized', Object.freeze({ errorCode: sessionResult.error }))
    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  const parsedRequest = await parseAdminManualJsonRequestBody(request, supplierAccountPatchSchema)

  if (!parsedRequest.ok) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_management_invalid_request', Object.freeze({ errorCode: 'invalid_request' }))
    return createFailureResponse(400, 'invalid_request')
  }

  if (!adminSupplierAccountManagementAuthorizedGlobalRateLimiter.shouldAllowByKey(ADMIN_SUPPLIER_ACCOUNT_MANAGEMENT_AUTHORIZED_GLOBAL_KEY)) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_management_rate_limited', Object.freeze({ result: 'authorized_global' }))
    return createFailureResponse(429, 'rate_limited')
  }

  if (!adminSupplierAccountManagementAuthorizedRateLimiter.shouldAllowByKey(getAdminSupplierAccountManagementSessionRateLimitKey(sessionResult.adminUserId))) {
    writeStructuredRouteLog('warn', 'api_admin_supplier_account_management_rate_limited', Object.freeze({ result: 'authorized_session' }))
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const repository = createSupplierRepository(client)

      try {
        const account = await repository.updateAdminSupplierAccountPoolSettings({
          id: parsedRequest.value.supplierAccountId,
          ...(parsedRequest.value.accountLabel !== undefined ? { accountLabel: parsedRequest.value.accountLabel } : {}),
          ...(parsedRequest.value.planTier !== undefined ? { planTier: parsedRequest.value.planTier } : {}),
          ...(parsedRequest.value.routeWeight !== undefined ? { routeWeight: parsedRequest.value.routeWeight } : {}),
          ...(parsedRequest.value.disabled !== undefined ? { disabled: parsedRequest.value.disabled } : {}),
        })

        writeStructuredRouteLog('info', 'api_admin_supplier_account_management_succeeded', Object.freeze({
          supplierAccountId: account.id,
          updatedAccountLabel: parsedRequest.value.accountLabel !== undefined,
          updatedPlanTier: parsedRequest.value.planTier !== undefined,
          updatedRouteWeight: parsedRequest.value.routeWeight !== undefined,
          updatedDisabled: parsedRequest.value.disabled !== undefined,
        }))

        return createMutationSuccessResponse(toAdminSupplierAccountView(account))
      } catch (error) {
        const mappedError = mapAdminSupplierAccountManagementError(error)

        writeStructuredRouteLog(mappedError.status >= 500 ? 'error' : 'warn', 'api_admin_supplier_account_management_failed', Object.freeze({
          supplierAccountId: parsedRequest.value.supplierAccountId,
          errorCode: mappedError.error,
        }))

        return createFailureResponse(mappedError.status, mappedError.error)
      }
    })
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_supplier_account_management_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch (error) {
      writeStructuredRouteLog('warn', 'api_admin_supplier_account_management_pool_cleanup_failed', Object.freeze({ errorName: getErrorName(error) }))
    }
  }

  return response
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

function getAdminSupplierAccountManagementSessionRateLimitKey(adminUserId: string): string {
  return `${ADMIN_SUPPLIER_ACCOUNT_MANAGEMENT_AUTHORIZED_SESSION_PREFIX}${createHash('sha256').update(adminUserId).digest('hex')}`
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: readonly AdminSupplierAccountView[]): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function createMutationSuccessResponse(account: AdminSupplierAccountView): NextResponse<ApiMutationSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data: Object.freeze({ account }) }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function createDeleteSuccessResponse(supplierAccountId: string): NextResponse<ApiDeleteSuccess> {
  return NextResponse.json(
    Object.freeze({ success: true, data: Object.freeze({ supplierAccountId }) }),
    { status: 200, headers: PRIVATE_NO_STORE_HEADERS },
  )
}

function toAdminSupplierAccountView(account: SupplierAccountRecord): AdminSupplierAccountView {
  return Object.freeze({
    ...toSupplierAccountView(account),
    routeWeight: account.routeWeight,
  })
}

function mapAdminSupplierAccountManagementError(error: unknown): Readonly<{ status: number; error: string }> {
  if (error instanceof Error && error.message === 'supplier_account_not_found') {
    return Object.freeze({ status: 404, error: 'supplier_account_not_found' })
  }

  if (error instanceof Error && error.message === 'invalid_supplier_status_transition') {
    return Object.freeze({ status: 409, error: 'invalid_supplier_status_transition' })
  }

  return Object.freeze({ status: 503, error: 'upstream_unavailable' })
}

function writeStructuredRouteLog(level: 'info' | 'warn' | 'error', event: string, metadata: Readonly<Record<string, unknown>>): void {
  process.stderr.write(`${createStructuredLog(Object.freeze({ level, event, metadata }))}\n`)
}

function getErrorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name
  }

  return 'UnknownError'
}

export function resetAdminSupplierAccountManagementRateLimitStateForTests(): void {
  adminSupplierAccountManagementAuthorizedRateLimiter.reset()
  adminSupplierAccountManagementAuthorizedGlobalRateLimiter.reset()
}
