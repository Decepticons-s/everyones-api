import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierConnectorContext, resolveSupplierSession } from '@/modules/suppliers/supplier-route-support'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

const NO_STORE_HEADERS = Object.freeze({ 'Cache-Control': 'no-store, max-age=0' })

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveSupplierSession(request.cookies)
  if (!sessionResult.ok) {
    return NextResponse.json({ error: sessionResult.error }, { status: sessionResult.status, headers: NO_STORE_HEADERS })
  }

  const config = loadConfig()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const accounts = await withDatabaseClient(pool, async (client) => {
      const connectorContext = createSupplierConnectorContext(config)
      const supplierService = createSupplierService({
        repository: createSupplierRepository(client),
        connector: connectorContext.connector,
        authorizationUrlPolicy: connectorContext.authorizationUrlPolicy,
      })

      return await supplierService.listAccountViews(sessionResult.session.supplierUserId)
    })

    return NextResponse.json({ accounts }, { status: 200, headers: NO_STORE_HEADERS })
  } catch {
    return NextResponse.json({ error: 'supplier_accounts_unavailable' }, { status: 500, headers: NO_STORE_HEADERS })
  } finally {
    await pool.end().catch(() => {})
  }
}
