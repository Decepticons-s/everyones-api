import type { DatabaseClient } from '@/modules/database/postgres'

export type BuyerApiKeyStatus = 'active' | 'revoked' | 'disabled'

type BuyerApiKeyRow = Readonly<{
  id: string
  buyer_user_id: string
  key_prefix: string
  key_hash: string
  status: BuyerApiKeyStatus
  selected_tier: string
  created_at: Date | string
  last_used_at: Date | string | null
  revoked_at: Date | string | null
}>

export type BuyerApiKeyRecord = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  status: BuyerApiKeyStatus
  selectedTier: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}>

export type BuyerApiKeyVerificationRecord = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  keyHash: string
  status: BuyerApiKeyStatus
  selectedTier: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}>

type CreateActiveOrDisabledBuyerApiKeyInput = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  keyHash: string
  status: 'active' | 'disabled'
  name: string | null
  revokedAt?: never
}>

type CreateRevokedBuyerApiKeyInput = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  keyHash: string
  status: 'revoked'
  name: string | null
  revokedAt?: string
}>

export type CreateBuyerApiKeyInput = CreateActiveOrDisabledBuyerApiKeyInput | CreateRevokedBuyerApiKeyInput

export type BuyerApiKeyRepository = Readonly<{
  createBuyerApiKey: (input: CreateBuyerApiKeyInput) => Promise<BuyerApiKeyRecord>
  findActiveForVerificationByPrefix: (keyPrefix: string) => Promise<BuyerApiKeyVerificationRecord | null>
  findActiveByBuyerUserId: (buyerUserId: string) => Promise<BuyerApiKeyRecord | null>
  updateSelectedTier: (buyerApiKeyId: string, tier: string) => Promise<void>
}>

export function createBuyerApiKeyRepository(client: DatabaseClient): BuyerApiKeyRepository {
  return Object.freeze({
    createBuyerApiKey: async (input) => {
      const revokedAt = input.status === 'revoked' ? (input.revokedAt ?? new Date().toISOString()) : null

      const result = await client.query<BuyerApiKeyRow>(
        `
INSERT INTO buyer_api_keys (
  id,
  buyer_user_id,
  key_prefix,
  key_hash,
  status,
  name,
  revoked_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, buyer_user_id, key_prefix, key_hash, status, selected_tier, created_at, last_used_at, revoked_at
`,
        [input.id, input.buyerUserId, input.keyPrefix, input.keyHash, input.status, input.name, revokedAt],
      )

      return mapSafeRow(requireSingleRow(result.rows))
    },
    findActiveForVerificationByPrefix: async (keyPrefix) => {
      const result = await client.query<BuyerApiKeyRow>(
        `
SELECT buyer_api_keys.id, buyer_api_keys.buyer_user_id, buyer_api_keys.key_prefix, buyer_api_keys.key_hash, buyer_api_keys.status, buyer_api_keys.selected_tier, buyer_api_keys.created_at, buyer_api_keys.last_used_at, buyer_api_keys.revoked_at
FROM buyer_api_keys
INNER JOIN users ON users.id = buyer_api_keys.buyer_user_id
  AND users.status = 'active'
INNER JOIN user_roles ON user_roles.user_id = buyer_api_keys.buyer_user_id
  AND user_roles.role_id = '00000000-0000-0000-0000-000000000001'
WHERE buyer_api_keys.key_prefix = $1
  AND buyer_api_keys.status = 'active'
ORDER BY buyer_api_keys.created_at DESC, buyer_api_keys.id DESC
LIMIT 1
`,
        [keyPrefix],
      )

      const row = result.rows[0]

      return row ? mapVerificationRow(row) : null
    },
    findActiveByBuyerUserId: async (buyerUserId) => {
      const result = await client.query<BuyerApiKeyRow>(
        `
SELECT buyer_api_keys.id, buyer_api_keys.buyer_user_id, buyer_api_keys.key_prefix, buyer_api_keys.key_hash, buyer_api_keys.status, buyer_api_keys.selected_tier, buyer_api_keys.created_at, buyer_api_keys.last_used_at, buyer_api_keys.revoked_at
FROM buyer_api_keys
INNER JOIN users ON users.id = buyer_api_keys.buyer_user_id
  AND users.status = 'active'
INNER JOIN user_roles ON user_roles.user_id = buyer_api_keys.buyer_user_id
  AND user_roles.role_id = '00000000-0000-0000-0000-000000000001'
WHERE buyer_api_keys.buyer_user_id = $1
  AND buyer_api_keys.status = 'active'
ORDER BY buyer_api_keys.created_at DESC, buyer_api_keys.id DESC
LIMIT 1
`,
        [buyerUserId],
      )

      const row = result.rows[0]

      return row ? mapSafeRow(row) : null
    },
    updateSelectedTier: async (buyerApiKeyId, tier) => {
      const result = await client.query<{ id: string }>(
        `
UPDATE buyer_api_keys
SET selected_tier = $2, updated_at = NOW()
WHERE id = $1
  AND status = 'active'
RETURNING id
`,
        [buyerApiKeyId, tier],
      )

      if (result.rows.length === 0) {
        throw new Error('buyer_api_key_not_found')
      }
    },
  })
}

function requireSingleRow<Row>(rows: readonly Row[]): Row {
  const row = rows[0]

  if (!row) {
    throw new Error('buyer_api_key_repository_expected_row')
  }

  return row
}

function mapSafeRow(row: BuyerApiKeyRow): BuyerApiKeyRecord {
  return Object.freeze({
    id: row.id,
    buyerUserId: row.buyer_user_id,
    keyPrefix: row.key_prefix,
    status: row.status,
    selectedTier: row.selected_tier,
    createdAt: toIsoString(row.created_at, 'created_at'),
    lastUsedAt: row.last_used_at ? toIsoString(row.last_used_at, 'last_used_at') : null,
    revokedAt: row.revoked_at ? toIsoString(row.revoked_at, 'revoked_at') : null,
  })
}

function mapVerificationRow(row: BuyerApiKeyRow): BuyerApiKeyVerificationRecord {
  return Object.freeze({
    id: row.id,
    buyerUserId: row.buyer_user_id,
    keyPrefix: row.key_prefix,
    keyHash: row.key_hash,
    status: row.status,
    selectedTier: row.selected_tier,
    createdAt: toIsoString(row.created_at, 'created_at'),
    lastUsedAt: row.last_used_at ? toIsoString(row.last_used_at, 'last_used_at') : null,
    revokedAt: row.revoked_at ? toIsoString(row.revoked_at, 'revoked_at') : null,
  })
}

function toIsoString(value: Date | string, column: 'created_at' | 'last_used_at' | 'revoked_at'): string {
  const timestamp = value instanceof Date ? value : new Date(value)

  if (Number.isNaN(timestamp.getTime())) {
    throw new Error(`buyer_api_key_repository_invalid_timestamp:${column}`)
  }

  return timestamp.toISOString()
}
