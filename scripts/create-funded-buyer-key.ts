import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, chmod, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { loadEnvConfig } from '@next/env'
import { z } from 'zod'

import { loadConfig } from '@/config/env'
import { hashPassword } from '@/modules/auth/password'
import { createBillingRepository } from '@/modules/billing/billing-repository'
import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRecord } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient, type DatabaseClient } from '@/modules/database/postgres'

const BUYER_ROLE_ID = '00000000-0000-0000-0000-000000000001'
const SUPPLIER_ROLE_ID = '00000000-0000-0000-0000-000000000002'
const DEFAULT_DISPLAY_NAME = 'Production Buyer'
const DEFAULT_KEY_NAME = 'Production acceptance key'
const DEFAULT_MIN_BALANCE_USD_CENTS = 10_000
const MAX_MIN_BALANCE_USD_CENTS = 10_000_000
const MAX_KEY_NAME_LENGTH = 80
const API_PREFIX_PATH = '/api/v1'

export type PasswordStatus =
  | 'generated_for_new_user'
  | 'provided_for_new_user'
  | 'unchanged_existing_user'
  | 'reset_existing_user'

export type CreateFundedBuyerKeyInput = Readonly<{
  buyerEmail: string
  buyerPassword: string | null
  displayName: string
  keyName: string
  minBalanceUsdCents: number
  buyerBaseUrl: string
  resetExistingPassword: boolean
}>

export type ResolvedFundedBuyerKeyEnv = CreateFundedBuyerKeyInput & Readonly<{
  secretOutputPath: string
}>

export type FundedBuyerKeySecrets = Readonly<{
  buyerEmail: string
  buyerPassword: string | null
  buyerBaseUrl: string
  buyerApiKey: string
  smokeEnv: Readonly<{
    BUYER_BASE_URL: string
    BUYER_API_KEY: string
  }>
}>

export type CreateFundedBuyerKeyResult = Readonly<{
  status: 'ok'
  buyerUserId: string
  buyerEmail: string
  buyerBaseUrl: string
  balanceBeforeUsdCents: number
  balanceAfterUsdCents: number
  topUpAppliedUsdCents: number
  passwordStatus: PasswordStatus
  key: BuyerApiKeyRecord
  nextStep: string
  secrets: FundedBuyerKeySecrets
}>

type UserRow = Readonly<{
  id: string
  status: string
}>

type WalletRow = Readonly<{
  id: string
  status: string
  balance_usd_cents: string | number
}>

const envSchema = z.object({
  FUNDED_BUYER_EMAIL: z.string().email(),
  FUNDED_BUYER_PASSWORD: z.string().min(12).optional(),
  FUNDED_BUYER_DISPLAY_NAME: z.string().optional(),
  FUNDED_BUYER_KEY_NAME: z.string().optional(),
  FUNDED_BUYER_MIN_BALANCE_USD_CENTS: z.coerce.number().int().positive().max(MAX_MIN_BALANCE_USD_CENTS).default(DEFAULT_MIN_BALANCE_USD_CENTS),
  FUNDED_BUYER_BASE_URL: z.string().optional(),
  FUNDED_BUYER_OUTPUT_PATH: z.string().optional(),
  FUNDED_BUYER_RESET_EXISTING_PASSWORD: z.enum(['true', 'false']).default('false'),
  APP_ORIGIN: z.string().optional(),
})

export function resolveFundedBuyerKeyEnv(env: Readonly<Record<string, string | undefined>>, cwd: string = process.cwd()): ResolvedFundedBuyerKeyEnv {
  const parsed = envSchema.parse(env)
  const displayName = normalizeNonEmptyString(parsed.FUNDED_BUYER_DISPLAY_NAME, DEFAULT_DISPLAY_NAME, 'FUNDED_BUYER_DISPLAY_NAME')
  const keyName = normalizeNonEmptyString(parsed.FUNDED_BUYER_KEY_NAME, DEFAULT_KEY_NAME, 'FUNDED_BUYER_KEY_NAME')

  if (keyName.length > MAX_KEY_NAME_LENGTH) {
    throw new Error('FUNDED_BUYER_KEY_NAME must be at most 80 characters.')
  }

  return Object.freeze({
    buyerEmail: parsed.FUNDED_BUYER_EMAIL.trim().toLowerCase(),
    buyerPassword: parsed.FUNDED_BUYER_PASSWORD?.trim() ?? null,
    displayName,
    keyName,
    minBalanceUsdCents: parsed.FUNDED_BUYER_MIN_BALANCE_USD_CENTS,
    buyerBaseUrl: resolveBuyerBaseUrl(parsed.FUNDED_BUYER_BASE_URL, parsed.APP_ORIGIN),
    resetExistingPassword: parsed.FUNDED_BUYER_RESET_EXISTING_PASSWORD === 'true',
    secretOutputPath: resolveSecretOutputPath(parsed.FUNDED_BUYER_OUTPUT_PATH, cwd),
  })
}

export async function createFundedBuyerKey(client: DatabaseClient, input: CreateFundedBuyerKeyInput): Promise<CreateFundedBuyerKeyResult> {
  assertCreateInput(input)

  const ensuredBuyer = await ensureBuyer(client, input)
  const billingRepository = createBillingRepository(client)
  const balanceBeforeUsdCents = await billingRepository.getBuyerBalanceUsdCents(ensuredBuyer.buyerUserId)

  if (balanceBeforeUsdCents === null) {
    throw new Error('funded_buyer_wallet_not_found')
  }

  const topUpAppliedUsdCents = Math.max(0, input.minBalanceUsdCents - balanceBeforeUsdCents)
  const balanceAfterUsdCents = topUpAppliedUsdCents > 0
    ? await billingRepository.adminTopUp({
        buyerUserId: ensuredBuyer.buyerUserId,
        amountUsdCents: topUpAppliedUsdCents,
      })
    : balanceBeforeUsdCents

  const keyMaterial = await createBuyerApiKeyMaterial()
  const keyRepository = createBuyerApiKeyRepository(client)
  const key = await createBuyerApiKeyWithRetry(keyRepository, {
    buyerUserId: ensuredBuyer.buyerUserId,
    keyHash: keyMaterial.hash,
    keyPrefix: keyMaterial.prefix,
    keyName: input.keyName,
  })

  return createResultWithNonEnumerableSecrets({
    status: 'ok',
    buyerUserId: ensuredBuyer.buyerUserId,
    buyerEmail: input.buyerEmail,
    buyerBaseUrl: input.buyerBaseUrl,
    balanceBeforeUsdCents,
    balanceAfterUsdCents,
    topUpAppliedUsdCents,
    passwordStatus: ensuredBuyer.passwordStatus,
    key,
    nextStep: 'Write the secret file, then run npm run gateway:smoke with BUYER_BASE_URL and BUYER_API_KEY from that file.',
  }, Object.freeze({
    buyerEmail: input.buyerEmail,
    buyerPassword: ensuredBuyer.buyerPasswordForOutput,
    buyerBaseUrl: input.buyerBaseUrl,
    buyerApiKey: keyMaterial.plaintextKey,
    smokeEnv: Object.freeze({
      BUYER_BASE_URL: input.buyerBaseUrl,
      BUYER_API_KEY: keyMaterial.plaintextKey,
    }),
  }))
}

export async function writeFundedBuyerKeySecretFile(secrets: FundedBuyerKeySecrets, outputPath: string, cwd: string = process.cwd()): Promise<void> {
  const resolvedOutputPath = resolveSecretOutputPath(outputPath, cwd)
  await mkdir(dirname(resolvedOutputPath), { recursive: true, mode: 0o700 })
  await chmod(resolve(cwd, '.local'), 0o700).catch(() => undefined)
  await writeFile(resolvedOutputPath, `${JSON.stringify(secrets, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  await chmod(resolvedOutputPath, 0o600)
}

function createResultWithNonEnumerableSecrets(
  summary: Omit<CreateFundedBuyerKeyResult, 'secrets'>,
  secrets: FundedBuyerKeySecrets,
): CreateFundedBuyerKeyResult {
  const result = { ...summary } as CreateFundedBuyerKeyResult
  Object.defineProperty(result, 'secrets', {
    value: secrets,
    enumerable: false,
    configurable: false,
    writable: false,
  })
  return Object.freeze(result)
}

async function ensureBuyer(
  client: DatabaseClient,
  input: CreateFundedBuyerKeyInput,
): Promise<Readonly<{ buyerUserId: string; passwordStatus: PasswordStatus; buyerPasswordForOutput: string | null }>> {
  const existingUser = await findUserByEmail(client, input.buyerEmail)
  const generatedPassword = input.buyerPassword ?? generatePassword()

  await client.query('BEGIN')

  try {
    const ensuredUser = existingUser
      ? await ensureExistingBuyerUser(client, input, existingUser, generatedPassword)
      : await createBuyerUser(client, input, generatedPassword)

    await ensureMarketplaceRoles(client, ensuredUser.buyerUserId)
    await ensureBuyerWallet(client, ensuredUser.buyerUserId)
    await ensureSupplierWallet(client, ensuredUser.buyerUserId)
    await client.query('COMMIT')

    return ensuredUser
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Preserve the original error.
    }
    throw error
  }
}

async function findUserByEmail(client: DatabaseClient, email: string): Promise<UserRow | null> {
  const result = await client.query<UserRow>(
    `
SELECT id, status
FROM users
WHERE lower(email) = lower($1)
LIMIT 1
`,
    [email],
  )

  return result.rows[0] ?? null
}

async function ensureExistingBuyerUser(
  client: DatabaseClient,
  input: CreateFundedBuyerKeyInput,
  user: UserRow,
  generatedPassword: string,
): Promise<Readonly<{ buyerUserId: string; passwordStatus: PasswordStatus; buyerPasswordForOutput: string | null }>> {
  if (user.status !== 'active') {
    throw new Error('funded_buyer_user_not_active')
  }

  if (!input.resetExistingPassword) {
    return Object.freeze({
      buyerUserId: user.id,
      passwordStatus: 'unchanged_existing_user' as const,
      buyerPasswordForOutput: null,
    })
  }

  const nextPassword = input.buyerPassword ?? generatedPassword
  await client.query(
    `
UPDATE users
SET password_hash = $1,
    display_name = $2,
    updated_at = NOW()
WHERE id = $3
`,
    [await hashPassword(nextPassword), input.displayName, user.id],
  )

  return Object.freeze({
    buyerUserId: user.id,
    passwordStatus: 'reset_existing_user' as const,
    buyerPasswordForOutput: nextPassword,
  })
}

async function createBuyerUser(
  client: DatabaseClient,
  input: CreateFundedBuyerKeyInput,
  generatedPassword: string,
): Promise<Readonly<{ buyerUserId: string; passwordStatus: PasswordStatus; buyerPasswordForOutput: string }>> {
  const userId = randomUUID()
  const nextPassword = input.buyerPassword ?? generatedPassword

  await client.query(
    `
INSERT INTO users (id, email, password_hash, display_name, status)
VALUES ($1, $2, $3, $4, 'active')
`,
    [userId, input.buyerEmail, await hashPassword(nextPassword), input.displayName],
  )

  return Object.freeze({
    buyerUserId: userId,
    passwordStatus: input.buyerPassword ? 'provided_for_new_user' as const : 'generated_for_new_user' as const,
    buyerPasswordForOutput: nextPassword,
  })
}

async function ensureMarketplaceRoles(client: DatabaseClient, buyerUserId: string): Promise<void> {
  await client.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, $2), ($1, $3)
ON CONFLICT (user_id, role_id) DO NOTHING
`,
    [buyerUserId, BUYER_ROLE_ID, SUPPLIER_ROLE_ID],
  )
}

async function ensureBuyerWallet(client: DatabaseClient, buyerUserId: string): Promise<void> {
  const existingWallet = await client.query<WalletRow>(
    `
SELECT id, status, balance_usd_cents
FROM wallets
WHERE user_id = $1
  AND wallet_type = 'buyer_cash'
  AND currency = 'USD'
LIMIT 1
`,
    [buyerUserId],
  )
  const wallet = existingWallet.rows[0]

  if (wallet && wallet.status !== 'active') {
    throw new Error('funded_buyer_wallet_not_active')
  }

  if (wallet) {
    return
  }

  await client.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ($1, $2, 'buyer_cash', 'USD', 'active', 0)
`,
    [randomUUID(), buyerUserId],
  )
}

async function ensureSupplierWallet(client: DatabaseClient, buyerUserId: string): Promise<void> {
  const existingWallet = await client.query<WalletRow>(
    `
SELECT id, status, balance_usd_cents
FROM wallets
WHERE user_id = $1
  AND wallet_type = 'supplier_payable'
  AND currency = 'USD'
LIMIT 1
`,
    [buyerUserId],
  )
  const wallet = existingWallet.rows[0]

  if (wallet && wallet.status !== 'active') {
    throw new Error('funded_buyer_supplier_wallet_not_active')
  }

  if (wallet) {
    return
  }

  await client.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ($1, $2, 'supplier_payable', 'USD', 'active', 0)
`,
    [randomUUID(), buyerUserId],
  )
}

async function createBuyerApiKeyWithRetry(
  repository: ReturnType<typeof createBuyerApiKeyRepository>,
  input: Readonly<{
    buyerUserId: string
    keyPrefix: string
    keyHash: string
    keyName: string
  }>,
): Promise<BuyerApiKeyRecord> {
  let lastError: unknown

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await repository.createBuyerApiKey({
        id: randomUUID(),
        buyerUserId: input.buyerUserId,
        keyPrefix: input.keyPrefix,
        keyHash: input.keyHash,
        status: 'active',
        name: input.keyName,
      })
    } catch (error) {
      lastError = error
      if (!isUniqueViolation(error)) {
        throw error
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('buyer_api_key_generation_failed')
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as Record<string, unknown>).code === '23505'
}

function assertCreateInput(input: CreateFundedBuyerKeyInput): void {
  if (!Number.isInteger(input.minBalanceUsdCents) || input.minBalanceUsdCents <= 0 || input.minBalanceUsdCents > MAX_MIN_BALANCE_USD_CENTS) {
    throw new Error('FUNDED_BUYER_MIN_BALANCE_USD_CENTS is invalid.')
  }
  if (input.keyName.trim().length === 0 || input.keyName.length > MAX_KEY_NAME_LENGTH) {
    throw new Error('FUNDED_BUYER_KEY_NAME is invalid.')
  }
}

function normalizeNonEmptyString(value: string | undefined, fallback: string, envName: string): string {
  const normalized = (value ?? fallback).trim()

  if (!normalized) {
    throw new Error(`${envName} must not be empty.`)
  }

  return normalized
}

function resolveBuyerBaseUrl(rawBuyerBaseUrl: string | undefined, rawAppOrigin: string | undefined): string {
  if (rawBuyerBaseUrl?.trim()) {
    return normalizeBuyerBaseUrl(rawBuyerBaseUrl)
  }

  if (!rawAppOrigin?.trim()) {
    throw new Error('FUNDED_BUYER_BASE_URL or APP_ORIGIN is required.')
  }

  const origin = normalizeBareOrigin(rawAppOrigin, 'APP_ORIGIN')
  return `${origin}${API_PREFIX_PATH}`
}

function normalizeBuyerBaseUrl(rawUrl: string): string {
  const parsedUrl = parseHttpUrl(rawUrl, 'FUNDED_BUYER_BASE_URL')
  const normalizedPath = parsedUrl.pathname.replace(/\/+$/u, '')

  if (normalizedPath !== API_PREFIX_PATH) {
    throw new Error(`FUNDED_BUYER_BASE_URL must end with ${API_PREFIX_PATH}.`)
  }

  parsedUrl.pathname = API_PREFIX_PATH
  return parsedUrl.toString().replace(/\/$/u, '')
}

function normalizeBareOrigin(rawUrl: string, envName: string): string {
  const parsedUrl = parseHttpUrl(rawUrl, envName)

  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error(`${envName} must be a bare origin.`)
  }

  parsedUrl.pathname = ''
  return parsedUrl.toString().replace(/\/$/u, '')
}

function parseHttpUrl(rawUrl: string, envName: string): URL {
  let parsedUrl: URL

  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new Error(`${envName} must be a valid URL.`)
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error(`${envName} must use HTTP or HTTPS.`)
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error(`${envName} must not include credentials, query, or hash.`)
  }

  return parsedUrl
}

function resolveSecretOutputPath(rawOutputPath: string | undefined, cwd: string): string {
  const localDir = resolve(cwd, '.local')
  const outputPath = resolve(cwd, rawOutputPath?.trim() || join('.local', `generated-funded-buyer-${createTimestampForFileName()}.json`))
  const relativeToLocal = relative(localDir, outputPath)

  if (relativeToLocal === '' || relativeToLocal.startsWith('..') || isAbsolute(relativeToLocal)) {
    throw new Error('FUNDED_BUYER_OUTPUT_PATH must resolve inside .local.')
  }

  return outputPath
}

function createTimestampForFileName(): string {
  return new Date().toISOString().replace(/[:.]/gu, '-')
}

function generatePassword(): string {
  return `buyer-${randomBytes(18).toString('base64url')}`
}

function serializeSafeResult(result: CreateFundedBuyerKeyResult, secretOutputPath: string): string {
  return JSON.stringify({
    status: result.status,
    buyerUserId: result.buyerUserId,
    buyerEmail: result.buyerEmail,
    buyerBaseUrl: result.buyerBaseUrl,
    balanceBeforeUsdCents: result.balanceBeforeUsdCents,
    balanceAfterUsdCents: result.balanceAfterUsdCents,
    topUpAppliedUsdCents: result.topUpAppliedUsdCents,
    passwordStatus: result.passwordStatus,
    key: result.key,
    secretOutputPath,
    nextStep: result.nextStep,
  }, null, 2)
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const config = loadConfig()
  const env = resolveFundedBuyerKeyEnv(process.env)
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const result = await withDatabaseClient(pool, async (client) => createFundedBuyerKey(client, env))
    await writeFundedBuyerKeySecretFile(result.secrets, env.secretOutputPath)
    process.stdout.write(`${serializeSafeResult(result, env.secretOutputPath)}\n`)
  } finally {
    await pool.end()
  }
}

if (process.argv[1]?.endsWith('create-funded-buyer-key.ts')) {
  main().catch(() => {
    console.error('create funded buyer key failed')
    process.exit(1)
  })
}
