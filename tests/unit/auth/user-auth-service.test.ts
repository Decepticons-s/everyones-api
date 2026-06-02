import { describe, expect, test, vi } from 'vitest'

import { createUserAuthService } from '@/modules/auth/user-auth-service'
import { hashPassword } from '@/modules/auth/password'
import type { DatabaseClient, DatabaseQueryResult } from '@/modules/database/postgres'

function makeRows<T>(rows: T[]): DatabaseQueryResult<T> {
  return Object.freeze({ rows: Object.freeze(rows) })
}

function createClientMock(
  queryImpl?: (text: string, values?: readonly unknown[]) => Promise<DatabaseQueryResult<Record<string, unknown>>>,
): {
  client: DatabaseClient
  query: ReturnType<typeof vi.fn>
} {
  const query = vi.fn(queryImpl)
  const client = Object.freeze({ query }) as unknown as DatabaseClient

  return { client, query }
}

describe('user-auth-service', () => {
  describe('register', () => {
    test('throws invalid_input for empty displayName', async () => {
      const { client } = createClientMock()
      const service = createUserAuthService(client)

      await expect(service.register('test@example.com', 'password123', '')).rejects.toMatchObject({
        code: 'invalid_input',
        field: 'displayName',
      })
    })

    test('throws invalid_input for whitespace-only displayName', async () => {
      const { client } = createClientMock()
      const service = createUserAuthService(client)

      await expect(service.register('test@example.com', 'password123', '   ')).rejects.toMatchObject({
        code: 'invalid_input',
        field: 'displayName',
      })
    })

    test('throws invalid_input for invalid email', async () => {
      const { client } = createClientMock()
      const service = createUserAuthService(client)

      await expect(service.register('not-an-email', 'password123', 'Name')).rejects.toMatchObject({
        code: 'invalid_input',
        field: 'email',
      })
    })

    test('throws invalid_input for password shorter than 8 chars', async () => {
      const { client } = createClientMock()
      const service = createUserAuthService(client)

      await expect(service.register('test@example.com', 'short', 'Name')).rejects.toMatchObject({
        code: 'invalid_input',
        field: 'password',
      })
    })

    test('calls BEGIN, inserts user/roles/wallets, and COMMIT on success', async () => {
      let callIndex = 0
      const queryResults = [
        makeRows([]),
        makeRows([]),
        makeRows([]),
        makeRows([]),
        makeRows([]),
        makeRows([{ name: 'buyer' }, { name: 'supplier' }]),
      ]
      const { client, query } = createClientMock(async () => {
        const result = queryResults[callIndex] ?? makeRows([])
        callIndex++
        return result
      })

      const service = createUserAuthService(client)
      const result = await service.register('user@example.com', 'password123', 'Test User')

      expect(result.roles).toEqual(['buyer', 'supplier'])
      expect(typeof result.userId).toBe('string')
      expect(result.userId.length).toBeGreaterThan(0)
      expect(Object.isFrozen(result)).toBe(true)

      const calls = (query.mock.calls as Array<[string]>).map((c) => c[0])

      expect(calls[0]).toMatch(/BEGIN/)
      expect(calls[1]).toMatch(/INSERT INTO users/)
      expect(calls[2]).toMatch(/INSERT INTO user_roles/)
      expect(calls[3]).toMatch(/INSERT INTO wallets/)
      expect(calls[4]).toMatch(/COMMIT/)
    })

    test('throws email_taken and rolls back on duplicate email error', async () => {
      const { client } = createClientMock(async (text) => {
        if (text.includes('INSERT INTO users')) {
          const err = Object.assign(new Error('duplicate key'), {
            code: '23505',
            constraint: 'users_email_key',
          })
          throw err
        }
        return makeRows([])
      })

      const service = createUserAuthService(client)

      await expect(service.register('dupe@example.com', 'password123', 'Name')).rejects.toMatchObject({
        code: 'email_taken',
      })
    })

    test('rolls back and rethrows on unexpected error', async () => {
      const { client } = createClientMock(async (text) => {
        if (text.includes('INSERT INTO users')) {
          throw new Error('unexpected db error')
        }
        return makeRows([])
      })

      const service = createUserAuthService(client)

      await expect(service.register('user@example.com', 'password123', 'Name')).rejects.toThrow('unexpected db error')
    })
  })

  describe('login', () => {
    test('throws invalid_credentials when user not found', async () => {
      const { client } = createClientMock(async () => makeRows([]))
      const service = createUserAuthService(client)

      await expect(service.login('nobody@example.com', 'password123')).rejects.toMatchObject({
        code: 'invalid_credentials',
      })
    })

    test('throws invalid_credentials when password does not match', async () => {
      const correctHash = await hashPassword('correct-password')
      const { client } = createClientMock(async (text) => {
        if (text.includes('FROM users')) {
          return makeRows([
            {
              id: 'user-1',
              email: 'user@example.com',
              password_hash: correctHash,
              display_name: 'User',
              status: 'active',
            },
          ])
        }
        return makeRows([])
      })

      const service = createUserAuthService(client)

      await expect(service.login('user@example.com', 'wrong-password')).rejects.toMatchObject({
        code: 'invalid_credentials',
      })
    })

    test('throws account_disabled when user status is not active', async () => {
      const correctHash = await hashPassword('password123')
      const { client } = createClientMock(async (text) => {
        if (text.includes('FROM users')) {
          return makeRows([
            {
              id: 'user-1',
              email: 'user@example.com',
              password_hash: correctHash,
              display_name: 'User',
              status: 'disabled',
            },
          ])
        }
        return makeRows([])
      })

      const service = createUserAuthService(client)

      await expect(service.login('user@example.com', 'password123')).rejects.toMatchObject({
        code: 'account_disabled',
      })
    })

    test('returns userId and roles on successful login', async () => {
      const correctHash = await hashPassword('password123')
      const { client } = createClientMock(async (text) => {
        if (text.includes('FROM users')) {
          return makeRows([
            {
              id: 'user-abc',
              email: 'user@example.com',
              password_hash: correctHash,
              display_name: 'User',
              status: 'active',
            },
          ])
        }
        if (text.includes('FROM user_roles')) {
          return makeRows([{ name: 'buyer' }])
        }
        return makeRows([])
      })

      const service = createUserAuthService(client)
      const result = await service.login('user@example.com', 'password123')

      expect(result.userId).toBe('user-abc')
      expect(result.roles).toEqual(['buyer'])
      expect(Object.isFrozen(result)).toBe(true)
    })
  })
})
