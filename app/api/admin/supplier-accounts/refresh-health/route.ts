import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import {
  executeAdminManualHealthRefresh,
} from '@/modules/admin/admin-manual-health-refresh-handler'
import { createAdminManualHealthRefreshRateLimiter } from '@/modules/admin/admin-manual-health-refresh-rate-limiter'
import {
  createAdminManualUuidRequestBodySchema,
  parseAdminManualJsonRequestBody,
} from '@/modules/admin/admin-manual-request-body'
import {
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
} from '@/modules/admin/admin-manual-route-rate-limit-config'
import { createAdminManualRouteAuditHooks } from '@/modules/admin/admin-manual-route-audit-log'
import { resolveAdminSession } from '@/modules/admin/admin-session'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const adminManualHealthRefreshRateLimiter = createAdminManualHealthRefreshRateLimiter(
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
)

const adminManualHealthRefreshRouteAuditHooks = createAdminManualRouteAuditHooks('targetSupplierAccountId')
const requestBodySchema = createAdminManualUuidRequestBodySchema('supplierAccountId')

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    adminManualHealthRefreshRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_health_refresh',
      result: 'unauthorized',
      errorCode: 'unauthorized',
    })
    return createFailureResponse(sessionResult.status, 'unauthorized')
  }

  const parsedRequest = await parseAdminManualJsonRequestBody(request, requestBodySchema)

  if (!parsedRequest.ok) {
    adminManualHealthRefreshRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_health_refresh',
      result: 'invalid_request',
      errorCode: 'invalid_request',
    })
    return createFailureResponse(400, 'invalid_request')
  }

  try {
    const shouldAllow = await adminManualHealthRefreshRateLimiter.shouldAllow({
      supplierAccountId: parsedRequest.value.supplierAccountId,
    })

    if (!shouldAllow) {
      adminManualHealthRefreshRouteAuditHooks.onAuditEvent({
        action: 'admin_manual_health_refresh',
        result: 'rate_limited',
        targetSupplierAccountId: parsedRequest.value.supplierAccountId,
        errorCode: 'rate_limited',
      })
      return createFailureResponse(429, 'rate_limited')
    }
  } catch {
    adminManualHealthRefreshRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_health_refresh',
      result: 'rate_limited',
      targetSupplierAccountId: parsedRequest.value.supplierAccountId,
      errorCode: 'rate_limited',
    })
    return createFailureResponse(429, 'rate_limited')
  }

  const config = loadConfig()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    return await withDatabaseClient(pool, async (client) => {
      const connector = config.cliproxySidecar
        ? createCLIProxySidecarConnector({ config: config.cliproxySidecar })
        : createUnavailableSupplierConnector()

      const supplierService = createSupplierService({
        repository: createSupplierRepository(client),
        connector,
      })

      return await executeAdminManualHealthRefresh(parsedRequest.value, {
        refreshHealthByAccountId: supplierService.refreshHealthByAccountId,
        ...adminManualHealthRefreshRouteAuditHooks,
      })
    })
  } finally {
    await pool.end()
  }
}

export function resetAdminManualHealthRefreshRateLimitStateForTests(): void {
  adminManualHealthRefreshRateLimiter.reset()
}

function createFailureResponse(status: 400 | 401 | 403 | 429, error: string): NextResponse {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status })
}
