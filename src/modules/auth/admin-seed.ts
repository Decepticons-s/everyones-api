import { randomBytes, randomUUID, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'

import type { DatabaseClient } from '@/modules/database/postgres'

export type AdminSeedInput = Readonly<{
  email: string
  password: string
  displayName: string
}>

const scrypt = promisify(scryptCallback)
const PASSWORD_KEY_LENGTH = 64
const PASSWORD_SALT_BYTES = 16

export async function seedAdminUser(client: DatabaseClient, input: AdminSeedInput): Promise<void> {
  const userId = randomUUID()
  const passwordHash = await hashPassword(input.password)
  const normalizedEmail = input.email.toLowerCase()

  await client.query('BEGIN')

  try {
    const existingUser = await client.query<{ id: string }>('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [normalizedEmail])

    if (existingUser.rows.length > 0) {
      await client.query(
        `
UPDATE users
SET password_hash = $1, display_name = $2, updated_at = NOW()
WHERE id = $3
`,
        [passwordHash, input.displayName, existingUser.rows[0]?.id],
      )
    } else {
      await client.query(
        `
INSERT INTO users (id, email, password_hash, display_name, status)
VALUES ($1, $2, $3, $4, 'active')
`,
        [userId, normalizedEmail, passwordHash, input.displayName],
      )
    }

    await client.query(
      `
INSERT INTO user_roles (user_id, role_id)
SELECT users.id, roles.id
FROM users
JOIN roles ON roles.name = 'admin'
WHERE users.email = $1
ON CONFLICT (user_id, role_id) DO NOTHING
`,
      [normalizedEmail],
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(PASSWORD_SALT_BYTES).toString('base64url')
  const derivedKey = (await scrypt(password, salt, PASSWORD_KEY_LENGTH)) as Buffer

  return `scrypt$${salt}$${derivedKey.toString('base64url')}`
}
