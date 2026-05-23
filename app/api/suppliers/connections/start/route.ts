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

const startConnectionBodySchema = z.strictObject({
  provider: z.enum(['openai', 'anthropic', 'gemini']),
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveSupplierSession(request.cookies)
  if (!sessionResult.ok) {
    return NextResponse.json({ error: sessionResult.error }, { status: sessionResult.status, headers: NO_STORE_HEADERS })
  }

  const parsedBody = await parseSupplierConnectionJsonRequestBody(request, startConnectionBodySchema)
  if (!parsedBody.ok) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const config = loadConfig()
  if (!(await shouldAllowSupplierConnectionMutation(config, sessionResult.session.supplierUserId))) {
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

      return await supplierService.startConnection({
        supplierUserId: sessionResult.session.supplierUserId,
        provider: parsedBody.value.provider,
      })
    })

    return NextResponse.json(
      {
        authorizationUrl: result.authorizationUrl,
        connectorSessionRef: result.connectorSessionRef,
        provider: result.provider,
        expiresAt: result.expiresAt,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    )
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'supplier_user_not_authorized') {
      return NextResponse.json({ error: 'supplier_user_not_authorized' }, { status: 403, headers: NO_STORE_HEADERS })
    }

    return NextResponse.json({ error: 'supplier_connector_unavailable' }, { status: 502, headers: NO_STORE_HEADERS })
  } finally {
    await pool.end().catch(() => {})
  }
}
