import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { emitAdminManualAuditEvent, type AdminManualAuditEvent, type AdminManualAuditFailureEvent } from '@/modules/admin/admin-manual-audit-event'
import { createAdminManualCompletionReconcileHandler } from '@/modules/admin/admin-manual-completion-reconcile-handler'
import { createAdminManualReconcileRateLimiter } from '@/modules/admin/admin-manual-reconcile-rate-limiter'
import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const RATE_LIMIT_WINDOW_MS = 5_000
const RATE_LIMIT_MAX_REQUESTS_PER_WINDOW = 3
const RATE_LIMIT_STALE_KEY_TTL_MS = 60_000
const RATE_LIMIT_MAX_ENTRIES = 5_000

const adminManualReconcileRateLimiter = createAdminManualReconcileRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: RATE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: RATE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: RATE_LIMIT_MAX_ENTRIES,
})

const adminManualCompletionReconcileRouteAuditHooks = Object.freeze({
  onAuditEvent: writeAdminManualCompletionReconcileAuditEvent,
  onAuditFailure: writeAdminManualCompletionReconcileAuditFailure,
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authorizationResult = verifyAdminRouteAuthorization({
    authorizationHeader: request.headers.get('authorization') ?? undefined,
    adminTriggerToken: process.env.ADMIN_TRIGGER_TOKEN,
  })

  if (!authorizationResult.ok) {
    await emitAdminManualAuditEvent(adminManualCompletionReconcileRouteAuditHooks, {
      action: 'admin_manual_completion_reconcile',
      result: 'unauthorized',
      errorCode: 'unauthorized',
    })

    return NextResponse.json(authorizationResult.response, { status: 401 })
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

      const handler = createAdminManualCompletionReconcileHandler({
        adminTriggerToken: process.env.ADMIN_TRIGGER_TOKEN,
        reconcileConnectionCompletionBySessionId: supplierService.reconcileConnectionCompletionBySessionId,
        shouldAllowManualReconcileRequest: (rateLimitRequest) => adminManualReconcileRateLimiter.shouldAllow(rateLimitRequest),
        ...adminManualCompletionReconcileRouteAuditHooks,
      })

      return await handler(request)
    })
  } finally {
    await pool.end()
  }
}

function writeAdminManualCompletionReconcileAuditEvent(event: AdminManualAuditEvent): void {
  const level = event.result === 'failed' ? 'error' : event.result === 'succeeded' ? 'info' : 'warn'
  process.stdout.write(
    `${createStructuredLog({
      level,
      event: event.action,
      metadata: {
        result: event.result,
        targetConnectorSessionId: event.targetConnectorSessionId,
        errorCode: event.errorCode,
      },
    })}\n`,
  )
}

function writeAdminManualCompletionReconcileAuditFailure(event: AdminManualAuditFailureEvent): void {
  process.stdout.write(
    `${createStructuredLog({
      level: 'warn',
      event: event.action,
      metadata: {
        failure: event.failure,
        attemptedResult: event.attemptedResult,
        targetConnectorSessionId: event.targetConnectorSessionId,
        errorCode: event.errorCode,
      },
    })}\n`,
  )
}

export function resetAdminManualReconcileRateLimitStateForTests(): void {
  adminManualReconcileRateLimiter.reset()
}
