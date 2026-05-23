import { loadEnvConfig } from '@next/env'
import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createSupplierService } from '@/modules/suppliers/supplier-service'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

loadEnvConfig(process.cwd())

const SUPPLIER_USER_ID = process.env.SUPPLIER_USER_ID ?? 'fef0ceef-43e3-4ec9-a4a9-cd3a9ae91b0f'
const CONNECTOR_SESSION_REF = process.env.CONNECTOR_SESSION_REF ?? ''

async function main() {
  if (!CONNECTOR_SESSION_REF) {
    throw new Error('CONNECTOR_SESSION_REF is required (from start-supplier-connection output)')
  }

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
      return await service.completeConnection({
        supplierUserId: SUPPLIER_USER_ID,
        provider: 'openai',
        connectorSessionRef: CONNECTOR_SESSION_REF,
      })
    })

    console.log('\n=== completeConnection SUCCESS ===')
    console.log('Supplier account ID:', result.account.id)
    console.log('Account label:', result.account.accountLabel)
    console.log('Status:', result.account.status)
    console.log('\nSet for smoke tests:')
    console.log(`  CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID=${result.account.id}`)
    console.log('  CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF=<look up connector_account_ref from supplier_accounts where id above>')
  } finally {
    await pool.end()
  }
}

main().catch((e: unknown) => {
  console.error('Error:', e instanceof Error ? e.message : e)
  if (e instanceof Error && e.cause) console.error('Cause:', e.cause)
  process.exit(1)
})
