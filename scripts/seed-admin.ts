import { loadEnvConfig } from '@next/env'
import { z } from 'zod'

import { loadConfig } from '@/config/env'
import { seedAdminUser } from '@/modules/auth/admin-seed'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

loadEnvConfig(process.cwd())

const adminEnvSchema = z.object({
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(12),
  ADMIN_DISPLAY_NAME: z.string().min(1).default('Admin'),
})

async function main() {
  const config = loadConfig()
  const adminConfig = adminEnvSchema.parse(process.env)
  const pool = createDatabasePool(config.databaseUrl)

  try {
    await withDatabaseClient(pool, async (client) => {
      await seedAdminUser(client, {
        email: adminConfig.ADMIN_EMAIL,
        password: adminConfig.ADMIN_PASSWORD,
        displayName: adminConfig.ADMIN_DISPLAY_NAME,
      })
    })
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'admin seed failed'
  console.error(message)
  process.exit(1)
})
