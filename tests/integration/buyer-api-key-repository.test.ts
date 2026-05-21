import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function createBuyerUserWithRole(database: PGlite, userId: string): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
    [userId, `${userId}@example.com`, `Buyer ${userId}`],
  )

  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, '00000000-0000-0000-0000-000000000001')
`,
    [userId],
  )
}

const VALID_HASH_1 =
  'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltAAAAAAAAAAAAAAAAAAAAAA$hashaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const VALID_HASH_2 =
  'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltBBBBBBBBBBBBBBBBBBBBBB$hashbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const VALID_HASH_3 =
  'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltCCCCCCCCCCCCCCCCCCCCCC$hashcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
const VALID_HASH_4 =
  'scrypt$v1$N=16384,r=8,p=1,dkLen=64$saltDDDDDDDDDDDDDDDDDDDDDD$hashdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'

describe('buyer api key repository', () => {
  test('creates buyer api key without hash leakage and finds verification key by prefix', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000601'
    await createBuyerUserWithRole(database, buyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    const created = await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000601',
      buyerUserId,
      keyPrefix: 'eak_abc12345',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: 'primary',
    })

    expect(created).toEqual(
      expect.objectContaining({
        id: '70000000-0000-0000-0000-000000000601',
        buyerUserId,
        keyPrefix: 'eak_abc12345',
        status: 'active',
        revokedAt: null,
        lastUsedAt: null,
      }),
    )
    expect(created).not.toHaveProperty('keyHash')
    expect(created).not.toHaveProperty('plaintextKey')
    expect(Object.isFrozen(created)).toBe(true)

    const found = await repository.findActiveForVerificationByPrefix('eak_abc12345')

    expect(found).toEqual(
      expect.objectContaining({
        id: '70000000-0000-0000-0000-000000000601',
        buyerUserId,
        keyPrefix: 'eak_abc12345',
        keyHash:
          VALID_HASH_1,
        status: 'active',
        revokedAt: null,
        lastUsedAt: null,
      }),
    )
    expect(found).not.toHaveProperty('plaintextKey')
    expect(Object.isFrozen(found)).toBe(true)
  })

  test('lists a buyer own keys without leaking hashes or plaintext keys', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000621'
    const otherBuyerUserId = '10000000-0000-0000-0000-000000000622'
    await createBuyerUserWithRole(database, buyerUserId)
    await createBuyerUserWithRole(database, otherBuyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000621',
      buyerUserId,
      keyPrefix: 'eak_listown1',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: 'Production app',
    })
    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000622',
      buyerUserId,
      keyPrefix: 'eak_listown2',
      keyHash: VALID_HASH_2,
      status: 'revoked',
      name: 'Old key',
      revokedAt: '2026-04-28T00:00:00.000Z',
    })
    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000623',
      buyerUserId: otherBuyerUserId,
      keyPrefix: 'eak_listoth1',
      keyHash: VALID_HASH_3,
      status: 'active',
      name: 'Other buyer key',
    })

    const keys = await repository.listByBuyerUserId(buyerUserId)

    expect(keys).toEqual([
      expect.objectContaining({
        id: '70000000-0000-0000-0000-000000000622',
        buyerUserId,
        keyPrefix: 'eak_listown2',
        name: 'Old key',
        status: 'revoked',
      }),
      expect.objectContaining({
        id: '70000000-0000-0000-0000-000000000621',
        buyerUserId,
        keyPrefix: 'eak_listown1',
        name: 'Production app',
        status: 'active',
      }),
    ])
    expect(JSON.stringify(keys)).not.toContain('scrypt$v1')
    expect(JSON.stringify(keys)).not.toContain('plaintext')
    expect(Object.isFrozen(keys)).toBe(true)
    expect(keys.every((key) => Object.isFrozen(key))).toBe(true)
  })

  test('revokes only the matching buyer own key', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000623'
    const otherBuyerUserId = '10000000-0000-0000-0000-000000000624'
    await createBuyerUserWithRole(database, buyerUserId)
    await createBuyerUserWithRole(database, otherBuyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000624',
      buyerUserId,
      keyPrefix: 'eak_revoke01',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: 'Owned key',
    })
    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000625',
      buyerUserId: otherBuyerUserId,
      keyPrefix: 'eak_revoke02',
      keyHash: VALID_HASH_2,
      status: 'active',
      name: 'Other key',
    })

    await expect(repository.revokeForBuyer(Object.freeze({ buyerUserId, keyId: '70000000-0000-0000-0000-000000000625' }))).resolves.toBe(false)
    await expect(repository.revokeForBuyer(Object.freeze({ buyerUserId, keyId: '70000000-0000-0000-0000-000000000624' }))).resolves.toBe(true)

    const keys = await repository.listByBuyerUserId(buyerUserId)

    expect(keys).toEqual([
      expect.objectContaining({
        id: '70000000-0000-0000-0000-000000000624',
        status: 'revoked',
        revokedAt: expect.any(String),
      }),
    ])
    await expect(repository.findActiveForVerificationByPrefix('eak_revoke01')).resolves.toBeNull()
    await expect(repository.findActiveForVerificationByPrefix('eak_revoke02')).resolves.toEqual(expect.objectContaining({ buyerUserId: otherBuyerUserId }))
  })

  test('returns null for revoked disabled and missing prefix', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000602'
    await createBuyerUserWithRole(database, buyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000602',
      buyerUserId,
      keyPrefix: 'eak_revoked1',
      keyHash: VALID_HASH_2,
      status: 'revoked',
      name: null,
      revokedAt: '2026-04-28T00:00:00.000Z',
    })

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000603',
      buyerUserId,
      keyPrefix: 'eak_disable1',
      keyHash: VALID_HASH_3,
      status: 'disabled',
      name: null,
    })

    const revoked = await repository.findActiveForVerificationByPrefix('eak_revoked1')
    const disabled = await repository.findActiveForVerificationByPrefix('eak_disable1')
    const missing = await repository.findActiveForVerificationByPrefix('eak_missin_')

    expect(revoked).toBeNull()
    expect(disabled).toBeNull()
    expect(missing).toBeNull()
  })

  test('does not return active keys when the owner is not an active buyer', async () => {
    const database = await createMigratedDatabase()
    const disabledBuyerUserId = '10000000-0000-0000-0000-000000000614'
    await createBuyerUserWithRole(database, disabledBuyerUserId)
    await database.query(
      `
UPDATE users
SET status = 'disabled'
WHERE id = $1
`,
      [disabledBuyerUserId],
    )
    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000614',
      buyerUserId: disabledBuyerUserId,
      keyPrefix: 'eak_inactive',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: null,
    })
    await expect(repository.findActiveForVerificationByPrefix('eak_inactive')).resolves.toBeNull()
    await expect(repository.findActiveByBuyerUserId(disabledBuyerUserId)).resolves.toBeNull()
  })

  test('rejects duplicate active key prefix but allows reused prefix for non-active statuses', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000606'
    await createBuyerUserWithRole(database, buyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000608',
      buyerUserId,
      keyPrefix: 'eak_dupfx012',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: 'active-1',
    })

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000609',
        buyerUserId,
        keyPrefix: 'eak_dupfx012',
        keyHash: VALID_HASH_2,
        status: 'active',
        name: 'active-2',
      }),
    ).rejects.toThrow()

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000610',
        buyerUserId,
        keyPrefix: 'eak_dupfx012',
        keyHash: VALID_HASH_3,
        status: 'revoked',
        name: 'revoked-1',
        revokedAt: '2026-04-28T00:00:00.000Z',
      }),
    ).resolves.toEqual(expect.objectContaining({ status: 'revoked' }))
  })

  test('enforces key prefix and key hash format guards', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000607'
    await createBuyerUserWithRole(database, buyerUserId)

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000611',
        buyerUserId,
        keyPrefix: 'bad_prefix',
        keyHash: VALID_HASH_1,
        status: 'active',
        name: null,
      }),
    ).rejects.toThrow()

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000612',
        buyerUserId,
        keyPrefix: 'eak_valid01',
        keyHash: 'not-scrypt-format',
        status: 'active',
        name: null,
      }),
    ).rejects.toThrow()
  })

  test('throws invalid timestamp error with created_at context in verification mapping path', async () => {
    const fakeClient: DatabaseClient = Object.freeze({
      query: async <Row>() =>
        Object.freeze({
          rows: [
            {
              id: '70000000-0000-0000-0000-000000000613',
              buyer_user_id: '10000000-0000-0000-0000-000000000608',
              key_prefix: 'eak_badtime1',
              key_hash: VALID_HASH_1,
              status: 'active',
              created_at: 'not-a-timestamp',
              last_used_at: null,
              revoked_at: null,
            } as Row,
          ],
        }),
    })

    const repository = createBuyerApiKeyRepository(fakeClient)

    await expect(repository.findActiveForVerificationByPrefix('eak_badtime1')).rejects.toThrow(
      'buyer_api_key_repository_invalid_timestamp:created_at',
    )
  })

  test('enforces duplicate hash invalid status and buyer-role foreign key constraints', async () => {
    const database = await createMigratedDatabase()
    const buyerUserId = '10000000-0000-0000-0000-000000000604'
    const nonBuyerUserId = '10000000-0000-0000-0000-000000000605'

    await createBuyerUserWithRole(database, buyerUserId)
    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
      [nonBuyerUserId, `${nonBuyerUserId}@example.com`, `User ${nonBuyerUserId}`],
    )

    const repository = createBuyerApiKeyRepository(database as DatabaseClient)

    await repository.createBuyerApiKey({
      id: '70000000-0000-0000-0000-000000000604',
      buyerUserId,
      keyPrefix: 'eak_dup_hash',
      keyHash: VALID_HASH_1,
      status: 'active',
      name: 'dup-1',
    })

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000605',
        buyerUserId,
        keyPrefix: 'eak_duphsh22',
        keyHash: VALID_HASH_1,
        status: 'active',
        name: 'dup-2',
      }),
    ).rejects.toThrow()

    await expect(
      database.query(
        `
INSERT INTO buyer_api_keys (id, buyer_user_id, key_prefix, key_hash, status)
VALUES ($1, $2, $3, $4, $5)
`,
        ['70000000-0000-0000-0000-000000000606', buyerUserId, 'eak_invld01', VALID_HASH_2, 'invalid_status'],
      ),
    ).rejects.toThrow()

    await expect(
      repository.createBuyerApiKey({
        id: '70000000-0000-0000-0000-000000000607',
        buyerUserId: nonBuyerUserId,
        keyPrefix: 'eak_notbuyr1',
        keyHash: VALID_HASH_4,
        status: 'active',
        name: null,
      }),
    ).rejects.toThrow()
  })
})
