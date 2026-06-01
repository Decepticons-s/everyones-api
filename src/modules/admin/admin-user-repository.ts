import type { DatabaseClient } from '@/modules/database/postgres'

export type AdminUserStatus = 'active' | 'disabled' | 'pending_review'
export type AdminUserRole = 'admin' | 'buyer' | 'supplier'
export type AdminBuyerWalletStatus = 'active' | 'frozen' | 'closed'

export type AdminUserView = Readonly<{
  id: string
  email: string | null
  displayName: string
  status: AdminUserStatus
  roles: readonly AdminUserRole[]
  buyerWalletStatus: AdminBuyerWalletStatus | null
  buyerWalletBalanceUsdCents: number | null
  createdAt: string
  lastLoginAt: string | null
}>

export type AdminUserRepository = Readonly<{
  listRegisteredUsers: () => Promise<readonly AdminUserView[]>
}>

type AdminUserRow = Readonly<{
  id: string
  email: string | null
  display_name: string
  status: AdminUserStatus
  roles: readonly AdminUserRole[] | null
  buyer_wallet_status: AdminBuyerWalletStatus | null
  buyer_wallet_balance_usd_cents: string | number | null
  created_at: string | Date
  last_login_at: string | Date | null
}>

export const ADMIN_USER_LIST_LIMIT = 100

export function createAdminUserRepository(client: DatabaseClient): AdminUserRepository {
  return Object.freeze({
    listRegisteredUsers: async () => {
      const result = await client.query<AdminUserRow>(
        `
SELECT
  users.id,
  users.email,
  users.display_name,
  users.status,
  COALESCE(
    ARRAY_AGG(roles.name ORDER BY roles.name) FILTER (WHERE roles.name IS NOT NULL),
    ARRAY[]::TEXT[]
  ) AS roles,
  buyer_wallet.status AS buyer_wallet_status,
  buyer_wallet.balance_usd_cents AS buyer_wallet_balance_usd_cents,
  users.created_at,
  users.last_login_at
FROM users
LEFT JOIN user_roles ON user_roles.user_id = users.id
LEFT JOIN roles ON roles.id = user_roles.role_id
LEFT JOIN wallets AS buyer_wallet ON buyer_wallet.user_id = users.id
  AND buyer_wallet.wallet_type = 'buyer_cash'
  AND buyer_wallet.currency = 'USD'
GROUP BY
  users.id,
  users.email,
  users.display_name,
  users.status,
  buyer_wallet.status,
  buyer_wallet.balance_usd_cents,
  users.created_at,
  users.last_login_at
ORDER BY users.created_at DESC, users.id DESC
LIMIT $1
`,
        [ADMIN_USER_LIST_LIMIT],
      )

      return Object.freeze(result.rows.map(mapAdminUserRow))
    },
  })
}

function mapAdminUserRow(row: AdminUserRow): AdminUserView {
  return Object.freeze({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    roles: Object.freeze(Array.isArray(row.roles) ? row.roles.filter(isAdminUserRole) : []),
    buyerWalletStatus: row.buyer_wallet_status,
    buyerWalletBalanceUsdCents: row.buyer_wallet_balance_usd_cents === null ? null : toSafeInteger(row.buyer_wallet_balance_usd_cents),
    createdAt: toIsoString(row.created_at),
    lastLoginAt: row.last_login_at ? toIsoString(row.last_login_at) : null,
  })
}

function isAdminUserRole(value: unknown): value is AdminUserRole {
  return value === 'admin' || value === 'buyer' || value === 'supplier'
}

function toSafeInteger(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error('admin_user_integer_out_of_range')
  }

  return parsed
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value
}
