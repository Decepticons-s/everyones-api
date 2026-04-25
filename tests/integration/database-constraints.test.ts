import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

describe('database constraints', () => {
  test('enforces case-insensitive unique user emails', async () => {
    const database = await createMigratedDatabase()

    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000010', 'Buyer@Example.com', 'Buyer', 'active')
`,
    )

    await expect(
      database.query(
        `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000011', 'buyer@example.com', 'Buyer Duplicate', 'active')
`,
      ),
    ).rejects.toThrow()
  })

  test('enforces unique role names', async () => {
    const database = await createMigratedDatabase()

    await expect(database.query("INSERT INTO roles (id, name) VALUES ('00000000-0000-0000-0000-000000000999', 'buyer')")).rejects.toThrow()
  })

  test('enforces one wallet per user type and currency', async () => {
    const database = await createMigratedDatabase()

    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000001', 'buyer@example.com', 'Buyer', 'active')
`,
    )
    await database.query(
      `
INSERT INTO wallets (id, user_id, wallet_type, currency, status)
VALUES ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'buyer_cash', 'CNY', 'active')
`,
    )

    await expect(
      database.query(
        `
INSERT INTO wallets (id, user_id, wallet_type, currency, status)
VALUES ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'buyer_cash', 'CNY', 'active')
`,
      ),
    ).rejects.toThrow()
  })
})
