import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import {
  executeAdminManualHealthRefresh,
  preflightAdminManualHealthRefreshRequest,
} from '@/modules/admin/admin-manual-health-refresh-handler'
import { createAdminManualHealthRefreshRateLimiter } from '@/modules/admin/admin-manual-health-refresh-rate-limiter'
import { createAdminManualRouteAuditHooks } from '@/modules/admin/admin-manual-route-audit-log'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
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

const adminManualHealthRefreshRouteAuditHooks = createAdminManualRouteAuditHooks('targetSupplierAccountId')

export async function POST(request: NextRequest): Promise<NextResponse> {
  const preflight = await preflightAdminManualHealthRefreshRequest(request, {
    adminTriggerToken: process.env.ADMIN_TRIGGER_TOKEN,
    shouldAllowManualHealthRefreshRequest: (rateLimitRequest) => adminManualHealthRefreshRateLimiter.shouldAllow(rateLimitRequest),
    ...adminManualHealthRefreshRouteAuditHooks,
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
