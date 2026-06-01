import { describe, expect, test, vi } from 'vitest'

import { ADMIN_USER_LIST_LIMIT, createAdminUserRepository } from '@/modules/admin/admin-user-repository'
import type { DatabaseClient } from '@/modules/database/postgres'

describe('admin user repository', () => {
  test('lists registered users with safe buyer wallet fields', async () => {
    const query = vi.fn(async () => Object.freeze({
      rows: [
        Object.freeze({
          id: '10000000-0000-4000-8000-000000000777',
          email: 'buyer@example.com',
          display_name: 'Production Buyer',
          status: 'active',
          roles: ['buyer', 'supplier'],
          buyer_wallet_status: 'active',
          buyer_wallet_balance_usd_cents: '12345',
          created_at: new Date('2026-06-01T10:00:00.000Z'),
          last_login_at: null,
        }),
      ],
    }))
    const repository = createAdminUserRepository(Object.freeze({ query }) as unknown as DatabaseClient)

    const users = await repository.listRegisteredUsers()

    expect(users).toEqual([
      {
        id: '10000000-0000-4000-8000-000000000777',
        email: 'buyer@example.com',
        displayName: 'Production Buyer',
        status: 'active',
        roles: ['buyer', 'supplier'],
        buyerWalletStatus: 'active',
        buyerWalletBalanceUsdCents: 12345,
        createdAt: '2026-06-01T10:00:00.000Z',
        lastLoginAt: null,
      },
    ])
    expect(query).toHaveBeenCalledWith(expect.not.stringMatching(/password_hash|key_hash|credential|token/i), [ADMIN_USER_LIST_LIMIT])
  })

  test('normalizes nullable email, wallet, and role data', async () => {
    const query = vi.fn(async () => Object.freeze({
      rows: [
        Object.freeze({
          id: '10000000-0000-4000-8000-000000000778',
          email: null,
          display_name: 'Pending Buyer',
          status: 'pending_review',
          roles: null,
          buyer_wallet_status: null,
          buyer_wallet_balance_usd_cents: null,
          created_at: '2026-06-01T11:00:00.000Z',
          last_login_at: '2026-06-01T12:00:00.000Z',
        }),
      ],
    }))
    const repository = createAdminUserRepository(Object.freeze({ query }) as unknown as DatabaseClient)

    const users = await repository.listRegisteredUsers()

    expect(users).toEqual([
      {
        id: '10000000-0000-4000-8000-000000000778',
        email: null,
        displayName: 'Pending Buyer',
        status: 'pending_review',
        roles: [],
        buyerWalletStatus: null,
        buyerWalletBalanceUsdCents: null,
        createdAt: '2026-06-01T11:00:00.000Z',
        lastLoginAt: '2026-06-01T12:00:00.000Z',
      },
    ])
  })
})
