import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { verifyBuyerApiKey } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { hashPassword, verifyPassword } from '@/modules/auth/password'
import {
  createFundedBuyerKey,
  resolveFundedBuyerKeyEnv,
  writeFundedBuyerKeySecretFile,
  type CreateFundedBuyerKeyInput,
} from '../../scripts/create-funded-buyer-key'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

function createBaseInput(overrides: Partial<CreateFundedBuyerKeyInput> = {}): CreateFundedBuyerKeyInput {
  return Object.freeze({
    buyerEmail: 'acceptance-buyer@example.com',
    buyerPassword: 'generated-test-password-123',
    displayName: 'Acceptance Buyer',
    keyName: 'Claude Code acceptance',
    minBalanceUsdCents: 2500,
    buyerBaseUrl: 'https://www.7787888.xyz/api/v1',
    resetExistingPassword: false,
    ...overrides,
  })
}

describe('create funded buyer key script', () => {
  test('creates a missing buyer, funds the wallet, creates a key, and writes secrets only to a local file', async () => {
    const database = await createMigratedDatabase()
    const input = createBaseInput()

    const result = await createFundedBuyerKey(database as DatabaseClient, input)

    expect(result).toMatchObject({
      status: 'ok',
      buyerEmail: input.buyerEmail,
      buyerBaseUrl: input.buyerBaseUrl,
      balanceBeforeUsdCents: 0,
      balanceAfterUsdCents: 2500,
      topUpAppliedUsdCents: 2500,
      passwordStatus: 'provided_for_new_user',
      key: expect.objectContaining({
        keyPrefix: expect.stringMatching(/^eak_[A-Za-z0-9_-]{8}$/),
        name: input.keyName,
        status: 'active',
      }),
    })

    const serializedSummary = JSON.stringify(result)
    expect(serializedSummary).not.toContain(result.secrets.buyerApiKey)
    expect(serializedSummary).not.toContain(input.buyerPassword)
    expect(serializedSummary).not.toContain('keyHash')

    const userResult = await database.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE lower(email) = lower($1)`,
      [input.buyerEmail],
    )
    expect(userResult.rows).toHaveLength(1)
    await expect(verifyPassword(input.buyerPassword!, userResult.rows[0]!.password_hash)).resolves.toBe(true)

    const roleResult = await database.query<{ name: string }>(
      `
SELECT roles.name
FROM user_roles
INNER JOIN roles ON roles.id = user_roles.role_id
WHERE user_id = $1
ORDER BY roles.name
`,
      [result.buyerUserId],
    )
    expect(roleResult.rows.map((row) => row.name)).toEqual(['buyer', 'supplier'])

    const walletResult = await database.query<{ wallet_type: string; balance_usd_cents: number }>(
      `
SELECT wallet_type, balance_usd_cents
FROM wallets
WHERE user_id = $1
  AND currency = 'USD'
ORDER BY wallet_type
`,
      [result.buyerUserId],
    )
    expect(walletResult.rows.map((row) => Object.freeze({
      walletType: row.wallet_type,
      balanceUsdCents: Number(row.balance_usd_cents),
    }))).toEqual([
      { walletType: 'buyer_cash', balanceUsdCents: 2500 },
      { walletType: 'supplier_payable', balanceUsdCents: 0 },
    ])

    const keyResult = await database.query<{ key_hash: string }>(
      `SELECT key_hash FROM buyer_api_keys WHERE id = $1`,
      [result.key.id],
    )
    await expect(verifyBuyerApiKey(result.secrets.buyerApiKey, keyResult.rows[0]!.key_hash)).resolves.toBe(true)

    const cwd = await mkdtemp(join(tmpdir(), 'funded-buyer-key-'))
    const outputPath = join(cwd, '.local', 'buyer.json')
    await writeFundedBuyerKeySecretFile(result.secrets, outputPath, cwd)
    const fileStats = await stat(outputPath)
    const secretFile = JSON.parse(await readFile(outputPath, 'utf8')) as Record<string, unknown>

    expect(fileStats.mode & 0o777).toBe(0o600)
    expect(secretFile).toEqual({
      buyerEmail: input.buyerEmail,
      buyerPassword: input.buyerPassword,
      buyerBaseUrl: input.buyerBaseUrl,
      buyerApiKey: result.secrets.buyerApiKey,
      smokeEnv: {
        BUYER_BASE_URL: input.buyerBaseUrl,
        BUYER_API_KEY: result.secrets.buyerApiKey,
      },
    })
  })

  test('reuses an existing active buyer and only tops up the balance difference', async () => {
    const database = await createMigratedDatabase()
    const existingPasswordHash = await hashPassword('existing-password-123')
    await database.query(
      `
INSERT INTO users (id, email, password_hash, display_name, status)
VALUES ('10000000-0000-4000-8000-000000000777', 'acceptance-buyer@example.com', $1, 'Existing Buyer', 'active')
`,
      [existingPasswordHash],
    )
    await database.query(
      `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-4000-8000-000000000777', '00000000-0000-0000-0000-000000000001')
`,
    )
    await database.query(
      `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ('20000000-0000-4000-8000-000000000777', '10000000-0000-4000-8000-000000000777', 'buyer_cash', 'USD', 'active', 2200)
`,
    )

    const result = await createFundedBuyerKey(database as DatabaseClient, createBaseInput({
      buyerPassword: null,
      minBalanceUsdCents: 2500,
    }))

    expect(result.buyerUserId).toBe('10000000-0000-4000-8000-000000000777')
    expect(result.balanceBeforeUsdCents).toBe(2200)
    expect(result.balanceAfterUsdCents).toBe(2500)
    expect(result.topUpAppliedUsdCents).toBe(300)
    expect(result.passwordStatus).toBe('unchanged_existing_user')
    expect(result.secrets.buyerPassword).toBeNull()

    const passwordResult = await database.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = '10000000-0000-4000-8000-000000000777'`,
    )
    expect(passwordResult.rows[0]!.password_hash).toBe(existingPasswordHash)

    const transactionResult = await database.query<{ amount_usd_cents: number; balance_after_usd_cents: number }>(
      `SELECT amount_usd_cents, balance_after_usd_cents FROM wallet_transactions WHERE reason = 'admin_topup'`,
    )
    expect(transactionResult.rows).toHaveLength(1)
    expect(Number(transactionResult.rows[0]!.amount_usd_cents)).toBe(300)
    expect(Number(transactionResult.rows[0]!.balance_after_usd_cents)).toBe(2500)

    const roleResult = await database.query<{ name: string }>(
      `
SELECT roles.name
FROM user_roles
INNER JOIN roles ON roles.id = user_roles.role_id
WHERE user_id = '10000000-0000-4000-8000-000000000777'
ORDER BY roles.name
`,
    )
    expect(roleResult.rows.map((row) => row.name)).toEqual(['buyer', 'supplier'])

    const supplierWalletResult = await database.query<{ balance_usd_cents: number }>(
      `
SELECT balance_usd_cents
FROM wallets
WHERE user_id = '10000000-0000-4000-8000-000000000777'
  AND wallet_type = 'supplier_payable'
  AND currency = 'USD'
`,
    )
    expect(supplierWalletResult.rows).toHaveLength(1)
    expect(Number(supplierWalletResult.rows[0]!.balance_usd_cents)).toBe(0)
  })

  test('resets an existing buyer password only when explicitly requested', async () => {
    const database = await createMigratedDatabase()
    await database.query(
      `
INSERT INTO users (id, email, password_hash, display_name, status)
VALUES ('10000000-0000-4000-8000-000000000778', 'acceptance-buyer@example.com', $1, 'Existing Buyer', 'active')
`,
      [await hashPassword('old-password-123')],
    )

    const result = await createFundedBuyerKey(database as DatabaseClient, createBaseInput({
      buyerPassword: 'new-password-123456',
      minBalanceUsdCents: 1000,
      resetExistingPassword: true,
    }))

    expect(result.passwordStatus).toBe('reset_existing_user')
    expect(result.secrets.buyerPassword).toBe('new-password-123456')

    const passwordResult = await database.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = '10000000-0000-4000-8000-000000000778'`,
    )
    await expect(verifyPassword('new-password-123456', passwordResult.rows[0]!.password_hash)).resolves.toBe(true)
  })

  test('resolves env defaults and rejects secret output outside .local', () => {
    const env = resolveFundedBuyerKeyEnv(
      Object.freeze({
        FUNDED_BUYER_EMAIL: 'buyer@example.com',
        APP_ORIGIN: 'https://www.7787888.xyz',
        FUNDED_BUYER_OUTPUT_PATH: '.local/buyer.json',
      }),
      '/repo',
    )

    expect(env.buyerBaseUrl).toBe('https://www.7787888.xyz/api/v1')
    expect(env.minBalanceUsdCents).toBe(10_000)
    expect(env.secretOutputPath).toBe('/repo/.local/buyer.json')

    expect(() =>
      resolveFundedBuyerKeyEnv(
        Object.freeze({
          FUNDED_BUYER_EMAIL: 'buyer@example.com',
          APP_ORIGIN: 'https://www.7787888.xyz',
          FUNDED_BUYER_OUTPUT_PATH: '../buyer.json',
        }),
        '/repo',
      ),
    ).toThrow(/FUNDED_BUYER_OUTPUT_PATH must resolve inside/)
  })
})
