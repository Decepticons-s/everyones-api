import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { bootstrapDevBuyerHarness } from '@/modules/auth/dev-buyer-bootstrap-service'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'

const DEV_BUYER_BOOTSTRAP_RESPONSE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
})

function createDevBuyerBootstrapResponse(body: Readonly<Record<string, string>>, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: DEV_BUYER_BOOTSTRAP_RESPONSE_HEADERS,
  })
}

function isDevBuyerBootstrapAllowed(request: NextRequest): boolean {
  const isAllowedEnvironment = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
  if (!isAllowedEnvironment) {
    return false
  }

  if (process.env.DEV_BUYER_BOOTSTRAP_ENABLED !== 'true') {
    return false
  }

  const configuredToken = process.env.DEV_BUYER_BOOTSTRAP_TOKEN
  if (typeof configuredToken !== 'string' || configuredToken.length === 0) {
    return false
  }

  return request.headers.get('x-dev-buyer-bootstrap-token') === configuredToken
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isDevBuyerBootstrapAllowed(request)) {
    return createDevBuyerBootstrapResponse({ error: 'not_found' }, 404)
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    const body = await withDatabaseClient(pool, async (client) => {
      return await bootstrapDevBuyerHarness(client)
    })

    return createDevBuyerBootstrapResponse(body, 200)
  } catch {
    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_auth_dev_buyer_bootstrap_unavailable',
        metadata: Object.freeze({ stage: 'request' }),
      })}\n`,
    )
    return createDevBuyerBootstrapResponse({ error: 'upstream_unavailable' }, 503)
  } finally {
    if (pool !== null) {
      await pool.end().catch(() => {
        process.stderr.write(
          `${createStructuredLog({
            level: 'warn',
            event: 'api_auth_dev_buyer_bootstrap_pool_cleanup_failed',
            metadata: Object.freeze({ stage: 'pool_end' }),
          })}\n`,
        )
      })
    }
  }
}
