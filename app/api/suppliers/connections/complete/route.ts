import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import {
  createSupplierConnectorContext,
  parseSupplierConnectionJsonRequestBody,
  resolveSupplierSession,
  shouldAllowSupplierConnectionMutation,
} from '@/modules/suppliers/supplier-route-support'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const NO_STORE_HEADERS = Object.freeze({ 'Cache-Control': 'no-store, max-age=0' })

const completeConnectionBodySchema = z.strictObject({
  provider: z.enum(['openai', 'anthropic', 'gemini']),
  connectorSessionRef: z.string().min(1).max(512),
})

function isConnectionPollRequest(request: NextRequest): boolean {
  return (
    request.nextUrl.searchParams.get('poll') === '1' ||
    request.headers.get('x-everyones-connection-poll') === '1'
  )
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveSupplierSession(request.cookies)
  if (!sessionResult.ok) {
    return NextResponse.json({ error: sessionResult.error }, { status: sessionResult.status, headers: NO_STORE_HEADERS })
  }

  const parsedBody = await parseSupplierConnectionJsonRequestBody(request, completeConnectionBodySchema)
  if (!parsedBody.ok) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const isPollRequest = isConnectionPollRequest(request)

  const config = loadConfig()
  if (!(await shouldAllowSupplierConnectionMutation(config, sessionResult.session.supplierUserId))) {
    if (isPollRequest) {
      return NextResponse.json({ status: 'pending' }, { status: 200, headers: NO_STORE_HEADERS })
    }

    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: NO_STORE_HEADERS })
  }

  const pool = createDatabasePool(config.databaseUrl)

  try {
    const result = await withDatabaseClient(pool, async (client) => {
      const connectorContext = createSupplierConnectorContext(config)
      const supplierService = createSupplierService({
        repository: createSupplierRepository(client),
        connector: connectorContext.connector,
        authorizationUrlPolicy: connectorContext.authorizationUrlPolicy,
      })

      const completion = await supplierService.completeConnection({
        supplierUserId: sessionResult.session.supplierUserId,
        provider: parsedBody.value.provider,
        connectorSessionRef: parsedBody.value.connectorSessionRef,
      })

      // Best-effort: health-check the freshly connected account so it reaches
      // 'active'/'healthy' and joins its pool immediately. On failure the
      // account stays 'connected' and a later health check can still activate it.
      try {
        await supplierService.refreshHealth({
          supplierUserId: sessionResult.session.supplierUserId,
          supplierAccountId: completion.account.id,
        })
      } catch {
        return completion.account
      }

      const accounts = await supplierService.listAccountViews(sessionResult.session.supplierUserId)
      return accounts.find((account) => account.id === completion.account.id) ?? completion.account
    })

    return NextResponse.json({ account: result }, { status: 200, headers: NO_STORE_HEADERS })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : ''

    if (message === 'supplier_connector_session_not_found') {
      // Session never started, expired, or was already finalized — the supplier
      // should restart the OAuth flow.
      return NextResponse.json({ error: 'connection_session_not_found' }, { status: 404, headers: NO_STORE_HEADERS })
    }

    // The OAuth authorization has not finished yet (or failed). The supplier can
    // finish authorizing in the provider tab and retry from a fresh flow.
    if (isPollRequest) {
      return NextResponse.json({ status: 'pending' }, { status: 200, headers: NO_STORE_HEADERS })
    }

    return NextResponse.json({ error: 'connection_not_completed' }, { status: 409, headers: NO_STORE_HEADERS })
  } finally {
    await pool.end().catch(() => {})
  }
}
