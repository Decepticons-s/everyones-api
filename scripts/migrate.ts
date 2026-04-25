import { loadEnvConfig } from '@next/env'

import { loadConfig } from '@/config/env'
import { applyMigrations, checkMigrations, rollbackMigrations } from '@/modules/database/migration-runner'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

loadEnvConfig(process.cwd())

const command = process.argv[2]

async function main() {
  const config = loadConfig()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    await withDatabaseClient(pool, async (client) => {
      if (command === 'up') {
        await applyMigrations(client)
        return
      }

      if (command === 'check') {
        const result = await checkMigrations(client)

        if (result.pendingMigrationIds.length > 0) {
          throw new Error(`Pending migrations: ${result.pendingMigrationIds.join(', ')}`)
        }

        return
      }

      if (command === 'down') {
        await rollbackMigrations(client)
        return
      }

      throw new Error('Usage: tsx scripts/migrate.ts <up|down|check>')
    })
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'migration failed'
  console.error(message)
  process.exit(1)
})
