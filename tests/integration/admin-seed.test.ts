import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { hashPassword, seedAdminUser } from '@/modules/auth/admin-seed'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

describe('admin seed', () => {
  test('creates an admin user and role mapping idempotently', async () => {
    const database = await createMigratedDatabase()
    const input = {
      email: 'Admin@Example.com',
      password: 'secure-admin-password',
      displayName: 'Admin',
    }

    await seedAdminUser(database as DatabaseClient, input)
    await seedAdminUser(database as DatabaseClient, input)

    const result = await database.query<{ email: string; role_name: string; password_hash: string }>(
      `
SELECT users.email, users.password_hash, roles.name AS role_name
FROM users
JOIN user_roles ON user_roles.user_id = users.id
JOIN roles ON roles.id = user_roles.role_id
WHERE users.email = $1
`,
      [input.email.toLowerCase()],
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ email: 'admin@example.com', role_name: 'admin' })
    expect(result.rows[0]?.password_hash).toMatch(/^scrypt\$/)
    expect(result.rows[0]?.password_hash).not.toContain(input.password)
  })

  test('hashes passwords with unique salts', async () => {
    const firstHash = await hashPassword('same-password')
    const secondHash = await hashPassword('same-password')

    expect(firstHash).toMatch(/^scrypt\$/)
    expect(secondHash).toMatch(/^scrypt\$/)
    expect(firstHash).not.toBe(secondHash)
  })
})
