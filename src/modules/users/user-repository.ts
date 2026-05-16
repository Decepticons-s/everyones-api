import type { DatabaseClient } from '@/modules/database/postgres'

export type UserRow = Readonly<{
  id: string
  email: string
  password_hash: string
  display_name: string
  status: string
}>

type UserDbRow = Readonly<{
  id: string
  email: string
  password_hash: string
  display_name: string
  status: string
}>

type RoleRow = Readonly<{
  name: string
}>

export type UserRepository = Readonly<{
  findByEmail: (email: string) => Promise<UserRow | null>
  createUser: (data: { id: string; email: string; passwordHash: string; displayName: string }) => Promise<void>
  getUserRoles: (userId: string) => Promise<string[]>
}>

export function createUserRepository(client: DatabaseClient): UserRepository {
  return Object.freeze({
    findByEmail: async (email) => {
      const result = await client.query<UserDbRow>(
        `
SELECT id, email, password_hash, display_name, status
FROM users
WHERE lower(email) = lower($1)
LIMIT 1
`,
        [email],
      )

      const row = result.rows[0]

      return row
        ? Object.freeze({
            id: row.id,
            email: row.email,
            password_hash: row.password_hash,
            display_name: row.display_name,
            status: row.status,
          })
        : null
    },

    createUser: async (data) => {
      await client.query(
        `
INSERT INTO users (id, email, password_hash, display_name, status)
VALUES ($1, $2, $3, $4, 'active')
`,
        [data.id, data.email, data.passwordHash, data.displayName],
      )
    },

    getUserRoles: async (userId) => {
      const result = await client.query<RoleRow>(
        `
SELECT roles.name
FROM user_roles
INNER JOIN roles ON roles.id = user_roles.role_id
WHERE user_roles.user_id = $1
ORDER BY roles.name
`,
        [userId],
      )

      return result.rows.map((row) => row.name)
    },
  })
}
