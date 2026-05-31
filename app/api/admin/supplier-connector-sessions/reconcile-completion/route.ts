import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import {
  executeAdminManualCompletionReconcile,
} from '@/modules/admin/admin-manual-completion-reconcile-handler'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { createAdminManualReconcileRateLimiter } from '@/modules/admin/admin-manual-reconcile-rate-limiter'
import {
  createAdminManualUuidRequestBodySchema,
  parseAdminManualJsonRequestBody,
} from '@/modules/admin/admin-manual-request-body'
import {
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
} from '@/modules/admin/admin-manual-route-rate-limit-config'
import { createAdminManualRouteAuditHooks } from '@/modules/admin/admin-manual-route-audit-log'
import { resolveAdminSession } from '@/modules/admin/admin-session'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const adminManualReconcileRateLimiter = createAdminManualReconcileRateLimiter(
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
)

const ADMIN_MANUAL_RECONCILE_UNAUTHORIZED_RATE_LIMIT_KEY = 'admin-manual-reconcile:unauthorized'
const ADMIN_MANUAL_RECONCILE_AUTHORIZED_RATE_LIMIT_KEY = 'admin-manual-reconcile:authorized'
const adminManualReconcileUnauthorizedRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(
  ADMIN_MANUAL_ROUTE_RATE_LIMIT_DEFAULTS,
)
const adminManualReconcileAuthorizedRouteRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
)

const adminManualCompletionReconcileRouteAuditHooks = createAdminManualRouteAuditHooks('targetConnectorSessionId')
const requestBodySchema = createAdminManualUuidRequestBodySchema('connectorSessionId')

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    if (!adminManualReconcileUnauthorizedRateLimiter.shouldAllowByKey(ADMIN_MANUAL_RECONCILE_UNAUTHORIZED_RATE_LIMIT_KEY)) {
      adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        errorCode: 'rate_limited',
      })
      return createFailureResponse(429, 'rate_limited')
    }

    adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_completion_reconcile',
      result: 'unauthorized',
      errorCode: 'unauthorized',
    })
    return createFailureResponse(sessionResult.status, 'unauthorized')
  }

  if (!adminManualReconcileAuthorizedRouteRateLimiter.shouldAllowByKey(ADMIN_MANUAL_RECONCILE_AUTHORIZED_RATE_LIMIT_KEY)) {
    adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_completion_reconcile',
      result: 'rate_limited',
      errorCode: 'rate_limited',
    })
    return createFailureResponse(429, 'rate_limited')
  }

  const parsedRequest = await parseAdminManualJsonRequestBody(request, requestBodySchema)

  if (!parsedRequest.ok) {
    adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_completion_reconcile',
      result: 'invalid_request',
      errorCode: 'invalid_request',
    })
    return createFailureResponse(400, 'invalid_request')
  }

  try {
    const shouldAllow = await adminManualReconcileRateLimiter.shouldAllow({
      connectorSessionId: parsedRequest.value.connectorSessionId,
    })

    if (!shouldAllow) {
      adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        targetConnectorSessionId: parsedRequest.value.connectorSessionId,
        errorCode: 'rate_limited',
      })
      return createFailureResponse(429, 'rate_limited')
    }
  } catch {
    adminManualCompletionReconcileRouteAuditHooks.onAuditEvent({
      action: 'admin_manual_completion_reconcile',
      result: 'rate_limited',
      targetConnectorSessionId: parsedRequest.value.connectorSessionId,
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

      return await executeAdminManualCompletionReconcile(parsedRequest.value, {
        reconcileConnectionCompletionBySessionId: supplierService.reconcileConnectionCompletionBySessionId,
        ...adminManualCompletionReconcileRouteAuditHooks,
      })
    })
  } finally {
    await pool.end()
  }
}

export function resetAdminManualReconcileRateLimitStateForTests(): void {
  adminManualReconcileRateLimiter.reset()
  adminManualReconcileUnauthorizedRateLimiter.reset()
  adminManualReconcileAuthorizedRouteRateLimiter.reset()
}

function createFailureResponse(status: 400 | 401 | 403 | 429, error: string): NextResponse {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status })
}
