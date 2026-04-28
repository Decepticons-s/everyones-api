import type { DatabaseClient } from '@/modules/database/postgres'

export type BuyerApiKeyStatus = 'active' | 'revoked' | 'disabled'

type BuyerApiKeyRow = Readonly<{
  id: string
  buyer_user_id: string
  key_prefix: string
  key_hash: string
  status: BuyerApiKeyStatus
  created_at: Date | string
  last_used_at: Date | string | null
  revoked_at: Date | string | null
}>

export type BuyerApiKeyRecord = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  status: BuyerApiKeyStatus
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
RETURNING id, buyer_user_id, key_prefix, key_hash, status, created_at, last_used_at, revoked_at
`,
        [input.id, input.buyerUserId, input.keyPrefix, input.keyHash, input.status, input.name, revokedAt],
      )

      return mapSafeRow(requireSingleRow(result.rows))
    },
    findActiveForVerificationByPrefix: async (keyPrefix) => {
      const result = await client.query<BuyerApiKeyRow>(
        `
SELECT id, buyer_user_id, key_prefix, key_hash, status, created_at, last_used_at, revoked_at
FROM buyer_api_keys
WHERE key_prefix = $1
  AND status = 'active'
ORDER BY created_at DESC, id DESC
LIMIT 1
`,
        [keyPrefix],
      )

      const row = result.rows[0]

      return row ? mapVerificationRow(row) : null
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
