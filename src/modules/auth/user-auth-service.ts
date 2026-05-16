import type { DatabaseClient } from '@/modules/database/postgres'
import { createUserRepository } from '@/modules/users/user-repository'

import { hashPassword, verifyPassword } from './password'

const BUYER_ROLE_ID = '00000000-0000-0000-0000-000000000001'
const SUPPLIER_ROLE_ID = '00000000-0000-0000-0000-000000000002'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD_LENGTH = 8

export type UserAuthService = Readonly<{
  register: (
    email: string,
    password: string,
    displayName: string,
  ) => Promise<{ userId: string; roles: string[] }>
  login: (email: string, password: string) => Promise<{ userId: string; roles: string[] }>
}>

export function createUserAuthService(client: DatabaseClient): UserAuthService {
  const userRepository = createUserRepository(client)

  return Object.freeze({
    register: async (email, password, displayName) => {
      validateRegistrationInput(email, password, displayName)

      const userId = crypto.randomUUID()
      const passwordHash = await hashPassword(password)

      try {
        await client.query('BEGIN')

        await userRepository.createUser({ id: userId, email, passwordHash, displayName })

        await client.query(
          'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2), ($1, $3)',
          [userId, BUYER_ROLE_ID, SUPPLIER_ROLE_ID],
        )

        await client.query(
          `
INSERT INTO wallets (id, user_id, wallet_type, currency, status)
VALUES ($1, $2, 'buyer_cash', 'USD', 'active'),
       ($3, $2, 'supplier_payable', 'USD', 'active')
`,
          [crypto.randomUUID(), userId, crypto.randomUUID()],
        )

        await client.query('COMMIT')
      } catch (error: unknown) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Preserve original error, avoid leaking rollback internals.
        }

        if (isDuplicateEmailError(error)) {
          throw Object.freeze({ code: 'email_taken' })
        }

        throw error
      }

      const roles = await userRepository.getUserRoles(userId)

      return Object.freeze({ userId, roles })
    },

    login: async (email, password) => {
      const user = await userRepository.findByEmail(email)

      if (user === null) {
        throw Object.freeze({ code: 'invalid_credentials' })
      }

      const passwordValid = await verifyPassword(password, user.password_hash)

      if (!passwordValid) {
        throw Object.freeze({ code: 'invalid_credentials' })
      }

      if (user.status !== 'active') {
        throw Object.freeze({ code: 'account_disabled' })
      }

      const roles = await userRepository.getUserRoles(user.id)

      return Object.freeze({ userId: user.id, roles })
    },
  })
}

function validateRegistrationInput(email: string, password: string, displayName: string): void {
  if (typeof displayName !== 'string' || displayName.trim().length === 0) {
    throw Object.freeze({ code: 'invalid_input', field: 'displayName' })
  }

  if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) {
    throw Object.freeze({ code: 'invalid_input', field: 'email' })
  }

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw Object.freeze({ code: 'invalid_input', field: 'password' })
  }
}

function isDuplicateEmailError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }

  const pgError = error as Record<string, unknown>

  return pgError['code'] === '23505' && typeof pgError['constraint'] === 'string' && pgError['constraint'].includes('email')
}
