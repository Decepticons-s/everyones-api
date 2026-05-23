import { loadEnvConfig } from '@next/env'
import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createSupplierService } from '@/modules/suppliers/supplier-service'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

loadEnvConfig(process.cwd())

const SUPPLIER_USER_ID = process.env.SUPPLIER_USER_ID ?? 'fef0ceef-43e3-4ec9-a4a9-cd3a9ae91b0f'

async function main() {
  const config = loadConfig()

  if (!config.cliproxySidecar) {
    throw new Error('CLIPROXY_SIDECAR_BASE_URL is required (set in .env.local)')
  }

  const sidecarConfig = config.cliproxySidecar
  const pool = createDatabasePool(config.databaseUrl)

  const connector = createCLIProxySidecarConnector({ config: sidecarConfig })

  try {
    const result = await withDatabaseClient(pool, async (client) => {
      const repository = createSupplierRepository(client)
      const service = createSupplierService({
        repository,
        connector,
        authorizationUrlPolicy: { allowedEntries: sidecarConfig.authorizationUrlAllowlist },
      })
      return await service.startConnection({
        supplierUserId: SUPPLIER_USER_ID,
        provider: 'openai',
      })
    })

    if (result.status === 'started') {
      console.log('\n=== startConnection SUCCESS ===')
      console.log('connectorSessionRef:', result.connectorSessionRef)
      console.log('expiresAt:', result.expiresAt)
      console.log('\n>>> Authorization URL (open this in browser to complete OAuth):')
      console.log(result.authorizationUrl)
      console.log('\nNext: after OAuth, run completeConnection with connectorSessionRef above.')
    } else {
      console.error('startConnection failed:', JSON.stringify(result))
      process.exit(1)
    }
  } finally {
    await pool.end()
  }
}

main().catch((e: unknown) => {
  console.error('Error:', e instanceof Error ? e.message : e)
  if (e instanceof Error && e.cause) console.error('Cause:', e.cause)
  process.exit(1)
})
