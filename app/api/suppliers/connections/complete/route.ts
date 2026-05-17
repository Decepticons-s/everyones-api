import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierConnectorContext, resolveSupplierSession } from '@/modules/suppliers/supplier-route-support'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const NO_STORE_HEADERS = Object.freeze({ 'Cache-Control': 'no-store, max-age=0' })

const completeConnectionBodySchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'gemini']),
  connectorSessionRef: z.string().min(1).max(512),
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveSupplierSession(request.cookies)
  if (!sessionResult.ok) {
    return NextResponse.json({ error: sessionResult.error }, { status: sessionResult.status, headers: NO_STORE_HEADERS })
  }

  const parsedBody = completeConnectionBodySchema.safeParse(await request.json().catch(() => null))
  if (!parsedBody.success) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const config = loadConfig()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const result = await withDatabaseClient(pool, async (client) => {
      const connectorContext = createSupplierConnectorContext(config)
      const supplierService = createSupplierService({
        repository: createSupplierRepository(client),
        connector: connectorContext.connector,
        authorizationUrlPolicy: connectorContext.authorizationUrlPolicy,
      })

      return await supplierService.completeConnection({
        supplierUserId: sessionResult.session.supplierUserId,
        provider: parsedBody.data.provider,
        connectorSessionRef: parsedBody.data.connectorSessionRef,
      })
    })

    return NextResponse.json({ account: result.account }, { status: 200, headers: NO_STORE_HEADERS })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : ''

    if (message === 'supplier_connector_session_not_found') {
      // Session never started, expired, or was already finalized — the supplier
      // should restart the OAuth flow.
      return NextResponse.json({ error: 'connection_session_not_found' }, { status: 404, headers: NO_STORE_HEADERS })
    }

    // The OAuth authorization has not finished yet (or failed). The supplier can
    // finish authorizing in the provider tab and retry from a fresh flow.
    return NextResponse.json({ error: 'connection_not_completed' }, { status: 409, headers: NO_STORE_HEADERS })
  } finally {
    await pool.end().catch(() => {})
  }
}
