import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { type AdminManualAuditEvent, type AdminManualAuditFailureEvent } from '@/modules/admin/admin-manual-audit-event'
import {
  executeAdminManualCompletionReconcile,
  preflightAdminManualCompletionReconcileRequest,
} from '@/modules/admin/admin-manual-completion-reconcile-handler'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { createAdminManualReconcileRateLimiter } from '@/modules/admin/admin-manual-reconcile-rate-limiter'
import { parseAdminBearerAuthorization } from '@/modules/admin/admin-route-guard'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const RATE_LIMIT_WINDOW_MS = 5_000
const RATE_LIMIT_MAX_REQUESTS_PER_WINDOW = 3
const ROUTE_RATE_LIMIT_MAX_REQUESTS_PER_WINDOW = 30
const RATE_LIMIT_STALE_KEY_TTL_MS = 60_000
const RATE_LIMIT_MAX_ENTRIES = 5_000
const AUTH_FAILURE_RATE_LIMIT_KEY = 'auth_failure'
const INVALID_AUTHORIZED_ROUTE_RATE_LIMIT_KEY = 'invalid_authorized_route'

const adminManualReconcileRateLimiter = createAdminManualReconcileRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: RATE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: RATE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: RATE_LIMIT_MAX_ENTRIES,
})

const adminManualReconcileAuthFailureRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: RATE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: RATE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: RATE_LIMIT_MAX_ENTRIES,
})

const adminManualReconcileAuthorizedRouteRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: ROUTE_RATE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: RATE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: RATE_LIMIT_MAX_ENTRIES,
})

const adminManualCompletionReconcileRouteAuditHooks = Object.freeze({
  onAuditEvent: writeAdminManualCompletionReconcileAuditEvent,
  onAuditFailure: writeAdminManualCompletionReconcileAuditFailure,
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  const preflight = await preflightAdminManualCompletionReconcileRequest(request, {
    adminTriggerToken: process.env.ADMIN_TRIGGER_TOKEN,
    shouldAllowManualReconcileAuthFailure: () => adminManualReconcileAuthFailureRateLimiter.shouldAllowByKey(AUTH_FAILURE_RATE_LIMIT_KEY),
    shouldAllowManualReconcileAuthorizedRouteRequest: () =>
      adminManualReconcileAuthorizedRouteRateLimiter.shouldAllowByKey(createAuthorizedRouteRateLimitKey(request)),
    shouldAllowManualReconcileRequest: (rateLimitRequest) => adminManualReconcileRateLimiter.shouldAllow(rateLimitRequest),
    ...adminManualCompletionReconcileRouteAuditHooks,
  })

  if (!preflight.ok) {
    return preflight.response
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

      return await executeAdminManualCompletionReconcile(preflight.value, {
        reconcileConnectionCompletionBySessionId: supplierService.reconcileConnectionCompletionBySessionId,
        ...adminManualCompletionReconcileRouteAuditHooks,
      })
    })
  } finally {
    await pool.end()
  }
}

function createAuthorizedRouteRateLimitKey(request: NextRequest): string {
  const parsedAuthorization = parseAdminBearerAuthorization(request.headers.get('authorization') ?? undefined)

  if (!parsedAuthorization) {
    return INVALID_AUTHORIZED_ROUTE_RATE_LIMIT_KEY
  }

  return createHash('sha256')
    .update(parsedAuthorization.token)
    .digest('hex')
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
  adminManualReconcileAuthFailureRateLimiter.reset()
  adminManualReconcileAuthorizedRouteRateLimiter.reset()
}
