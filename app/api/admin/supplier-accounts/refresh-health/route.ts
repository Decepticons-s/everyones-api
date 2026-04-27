import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import {
  executeAdminManualHealthRefresh,
  preflightAdminManualHealthRefreshRequest,
} from '@/modules/admin/admin-manual-health-refresh-handler'
import { createAdminManualHealthRefreshRateLimiter } from '@/modules/admin/admin-manual-health-refresh-rate-limiter'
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

const adminManualHealthRefreshRateLimiter = createAdminManualHealthRefreshRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: RATE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: RATE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: RATE_LIMIT_MAX_ENTRIES,
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  const preflight = await preflightAdminManualHealthRefreshRequest(request, {
    adminTriggerToken: process.env.ADMIN_TRIGGER_TOKEN,
    shouldAllowManualHealthRefreshRequest: (rateLimitRequest) => adminManualHealthRefreshRateLimiter.shouldAllow(rateLimitRequest),
    onAuditEvent: (event) => {
      const level = event.result === 'failed' ? 'error' : event.result === 'succeeded' ? 'info' : 'warn'
      process.stdout.write(
        `${createStructuredLog({
          level,
          event: event.action,
          metadata: {
            result: event.result,
            targetSupplierAccountId: event.targetSupplierAccountId,
            errorCode: event.errorCode,
          },
        })}\n`,
      )
    },
    onAuditFailure: (event) => {
      process.stdout.write(
        `${createStructuredLog({
          level: 'warn',
          event: event.action,
          metadata: {
            failure: event.failure,
            attemptedResult: event.attemptedResult,
            targetSupplierAccountId: event.targetSupplierAccountId,
            errorCode: event.errorCode,
          },
        })}\n`,
      )
    },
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

      return await executeAdminManualHealthRefresh(preflight.value, {
        refreshHealthByAccountId: supplierService.refreshHealthByAccountId,
        onAuditEvent: (event) => {
          const level = event.result === 'failed' ? 'error' : event.result === 'succeeded' ? 'info' : 'warn'
          process.stdout.write(
            `${createStructuredLog({
              level,
              event: event.action,
              metadata: {
                result: event.result,
                targetSupplierAccountId: event.targetSupplierAccountId,
                errorCode: event.errorCode,
              },
            })}\n`,
          )
        },
        onAuditFailure: (event) => {
          process.stdout.write(
            `${createStructuredLog({
              level: 'warn',
              event: event.action,
              metadata: {
                failure: event.failure,
                attemptedResult: event.attemptedResult,
                targetSupplierAccountId: event.targetSupplierAccountId,
                errorCode: event.errorCode,
              },
            })}\n`,
          )
        },
      })
    })
  } finally {
    await pool.end()
  }
}

export function resetAdminManualHealthRefreshRateLimitStateForTests(): void {
  adminManualHealthRefreshRateLimiter.reset()
}
