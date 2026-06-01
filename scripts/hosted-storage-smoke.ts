import { randomUUID } from 'node:crypto'

import { loadEnvConfig } from '@next/env'
import Redis from 'ioredis'

import { checkMigrations } from '@/modules/database/migration-runner'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

export type HostedStorageSmokeEnv = Readonly<{
  databaseUrl: string
  redisUrl: string
  upstashRestUrl?: string
  upstashRestToken?: string
}>

export type HostedStorageSmokePostgresCheck = Readonly<{
  name: 'neon-postgres'
  status: 'ok'
  pendingMigrationCount: number
  activeModelCount: number
}>

export type HostedStorageSmokeRedisCheck = Readonly<{
  name: 'upstash-redis'
  status: 'ok'
  mode: 'tcp' | 'rest'
  ping: 'PONG'
  writeReadDelete: true
}>

export type HostedStorageSmokeResult = Readonly<{
  status: 'ok'
  checks: readonly [HostedStorageSmokePostgresCheck, HostedStorageSmokeRedisCheck]
  nextStep: string
}>

export type HostedStorageSmokeRedisClient = Readonly<{
  connect: () => Promise<void>
  ping: () => Promise<string>
  set: (key: string, value: string, mode: 'PX', ttlMs: number) => Promise<unknown>
  get: (key: string) => Promise<string | null>
  del: (key: string) => Promise<unknown>
  disconnect: () => void
}>

type HostedStorageSmokeDependencies = Readonly<{
  env: HostedStorageSmokeEnv
  checkPostgres?: (databaseUrl: string) => Promise<Readonly<{ pendingMigrationCount: number; activeModelCount: number }>>
  createRedisClient?: (redisUrl: string) => HostedStorageSmokeRedisClient
  fetch?: typeof fetch
  createSmokeKey?: () => string
}>

const REDIS_SMOKE_TTL_MS = 60_000
const NEXT_STEP_MESSAGE = 'Run gateway preflight and buyer smoke against the same production environment.'

export function readHostedStorageSmokeEnv(env: Readonly<Record<string, string | undefined>> = process.env): HostedStorageSmokeEnv {
  const databaseUrl = readRequiredEnvValue(env, 'DATABASE_URL')
  const redisUrl = readRedisUrl(env)
  const upstashRestEnv = readUpstashRestEnv(env)

  return Object.freeze({ databaseUrl, redisUrl, ...upstashRestEnv })
}

export async function runHostedStorageSmoke(dependencies: HostedStorageSmokeDependencies): Promise<HostedStorageSmokeResult> {
  const checkPostgres = dependencies.checkPostgres ?? checkHostedPostgres
  const createRedisClient = dependencies.createRedisClient ?? createDefaultRedisClient
  const fetchImplementation = dependencies.fetch ?? fetch
  const createSmokeKey = dependencies.createSmokeKey ?? (() => `everyones-api:storage-smoke:${randomUUID()}`)

  const postgresCheck = await checkPostgres(dependencies.env.databaseUrl)
  const redisCheck = dependencies.env.upstashRestUrl && dependencies.env.upstashRestToken
    ? await checkHostedRedisRest(dependencies.env.upstashRestUrl, dependencies.env.upstashRestToken, fetchImplementation, createSmokeKey)
    : await checkHostedRedisTcp(dependencies.env.redisUrl, createRedisClient, createSmokeKey)
  const postgresSmokeCheck: HostedStorageSmokePostgresCheck = Object.freeze({
    name: 'neon-postgres' as const,
    status: 'ok' as const,
    pendingMigrationCount: postgresCheck.pendingMigrationCount,
    activeModelCount: postgresCheck.activeModelCount,
  })
  const checks: readonly [HostedStorageSmokePostgresCheck, HostedStorageSmokeRedisCheck] = Object.freeze([
    postgresSmokeCheck,
    redisCheck,
  ])

  return Object.freeze({
    status: 'ok' as const,
    checks,
    nextStep: NEXT_STEP_MESSAGE,
  })
}

export function serializeHostedStorageSmokeResult(result: HostedStorageSmokeResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizeHostedStorageSmokeError(error: unknown, sensitiveValues: readonly string[]): Error {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const exactRedactedMessage = sensitiveValues
    .filter((value) => value.length > 0)
    .reduce((message, sensitiveValue) => message.replaceAll(sensitiveValue, '[REDACTED]'), rawMessage)
  const urlRedactedMessage = exactRedactedMessage
    .replace(/\bpostgres(?:ql)?:\/\/[^\s"'`<>]+/giu, '[REDACTED]')
    .replace(/\brediss?:\/\/[^\s"'`<>]+/giu, '[REDACTED]')

  return new Error(urlRedactedMessage)
}

async function checkHostedPostgres(
  databaseUrl: string,
): Promise<Readonly<{ pendingMigrationCount: number; activeModelCount: number }>> {
  const pool = createDatabasePool(databaseUrl)

  try {
    return await withDatabaseClient(pool, async (client) => {
      const [migrationCheck, modelCountResult] = await Promise.all([
        checkMigrations(client),
        client.query<{ count: string | number }>(
          `
SELECT COUNT(*) AS count
FROM model_catalog
WHERE status = 'active'
`,
        ),
      ])

      return Object.freeze({
        pendingMigrationCount: migrationCheck.pendingMigrationIds.length,
        activeModelCount: toSafeInteger(modelCountResult.rows[0]?.count ?? 0),
      })
    })
  } finally {
    await pool.end()
  }
}

async function checkHostedRedisTcp(
  redisUrl: string,
  createRedisClient: (redisUrl: string) => HostedStorageSmokeRedisClient,
  createSmokeKey: () => string,
): Promise<HostedStorageSmokeRedisCheck> {
  const client = createRedisClient(redisUrl)
  const smokeKey = createSmokeKey()

  try {
    await client.connect()
    const ping = await client.ping()
    if (ping !== 'PONG') {
      throw new Error('hosted_storage_redis_ping_failed')
    }

    await client.set(smokeKey, 'ok', 'PX', REDIS_SMOKE_TTL_MS)
    const readback = await client.get(smokeKey)
    if (readback !== 'ok') {
      throw new Error('hosted_storage_redis_readback_mismatch')
    }

    return Object.freeze({
      name: 'upstash-redis' as const,
      status: 'ok' as const,
      mode: 'tcp' as const,
      ping: 'PONG' as const,
      writeReadDelete: true as const,
    })
  } finally {
    await client.del(smokeKey).catch(() => undefined)
    client.disconnect()
  }
}

async function checkHostedRedisRest(
  upstashRestUrl: string,
  upstashRestToken: string,
  fetchImplementation: typeof fetch,
  createSmokeKey: () => string,
): Promise<HostedStorageSmokeRedisCheck> {
  const smokeKey = createSmokeKey()

  const ping = await requestUpstashRest(fetchImplementation, upstashRestUrl, upstashRestToken, ['ping'], 'GET')
  if (!isPlainObject(ping) || ping.result !== 'PONG') {
    throw new Error('hosted_storage_upstash_rest_ping_failed')
  }

  const setResult = await requestUpstashRest(fetchImplementation, upstashRestUrl, upstashRestToken, ['set', smokeKey, 'ok'], 'POST', 'EX=60')
  if (!isPlainObject(setResult) || setResult.result !== 'OK') {
    throw new Error('hosted_storage_upstash_rest_set_failed')
  }

  try {
    const getResult = await requestUpstashRest(fetchImplementation, upstashRestUrl, upstashRestToken, ['get', smokeKey], 'GET')
    if (!isPlainObject(getResult) || getResult.result !== 'ok') {
      throw new Error('hosted_storage_upstash_rest_readback_mismatch')
    }
  } finally {
    await requestUpstashRest(fetchImplementation, upstashRestUrl, upstashRestToken, ['del', smokeKey], 'POST').catch(() => undefined)
  }

  return Object.freeze({
    name: 'upstash-redis' as const,
    status: 'ok' as const,
    mode: 'rest' as const,
    ping: 'PONG' as const,
    writeReadDelete: true as const,
  })
}

async function requestUpstashRest(
  fetchImplementation: typeof fetch,
  upstashRestUrl: string,
  upstashRestToken: string,
  pathParts: readonly string[],
  method: 'GET' | 'POST',
  queryString?: string,
): Promise<unknown> {
  const baseUrl = normalizeBaseUrl(upstashRestUrl)
  const path = pathParts.map((part) => encodeURIComponent(part)).join('/')
  const url = `${baseUrl}/${path}${queryString ? `?${queryString}` : ''}`
  const response = await fetchImplementation(url, {
    method,
    headers: Object.freeze({
      authorization: `Bearer ${upstashRestToken}`,
      accept: 'application/json',
    }),
  })

  if (!response.ok) {
    throw new Error('hosted_storage_upstash_rest_request_failed')
  }

  const body = await response.json() as unknown
  if (!isPlainObject(body)) {
    throw new Error('hosted_storage_upstash_rest_unexpected_payload')
  }

  return body
}

function createDefaultRedisClient(redisUrl: string): HostedStorageSmokeRedisClient {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    connectTimeout: 10_000,
    commandTimeout: 10_000,
  })
  redis.on('error', () => undefined)

  return Object.freeze({
    connect: async () => redis.connect(),
    ping: async () => redis.ping(),
    set: async (key, value, mode, ttlMs) => redis.set(key, value, mode, ttlMs),
    get: async (key) => redis.get(key),
    del: async (key) => redis.del(key),
    disconnect: () => redis.disconnect(),
  })
}

function readRequiredEnvValue(env: Readonly<Record<string, string | undefined>>, name: 'DATABASE_URL'): string {
  const value = (env[name] ?? '').trim()
  if (!value) {
    throw new Error(`${name} is required.`)
  }

  return value
}

function readRedisUrl(env: Readonly<Record<string, string | undefined>>): string {
  const redisUrl = (env.REDIS_URL ?? '').trim()
  if (redisUrl) {
    return redisUrl
  }

  const kvUrl = (env.KV_URL ?? '').trim()
  if (kvUrl) {
    return kvUrl
  }

  throw new Error('REDIS_URL or KV_URL is required.')
}

function readUpstashRestEnv(env: Readonly<Record<string, string | undefined>>): Readonly<{ upstashRestUrl?: string; upstashRestToken?: string }> {
  const upstashRestUrl = (env.KV_REST_API_URL ?? '').trim()
  const upstashRestToken = (env.KV_REST_API_TOKEN ?? '').trim()

  if (!upstashRestUrl && !upstashRestToken) {
    return Object.freeze({})
  }

  if (!upstashRestUrl) {
    throw new Error('KV_REST_API_URL is required when KV_REST_API_TOKEN is set.')
  }

  if (!upstashRestToken) {
    throw new Error('KV_REST_API_TOKEN is required when KV_REST_API_URL is set.')
  }

  return Object.freeze({ upstashRestUrl: normalizeBaseUrl(upstashRestUrl), upstashRestToken })
}

function normalizeBaseUrl(rawUrl: string): string {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new Error('KV_REST_API_URL must be a valid URL.')
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('KV_REST_API_URL must use HTTPS.')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('KV_REST_API_URL must not include credentials, query, or hash.')
  }

  parsedUrl.pathname = parsedUrl.pathname.replace(/\/+$/u, '')
  return parsedUrl.toString().replace(/\/$/u, '')
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toSafeInteger(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('hosted_storage_unexpected_count')
  }

  return parsed
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const env = readHostedStorageSmokeEnv()
  const result = await runHostedStorageSmoke({ env })
  process.stdout.write(`${serializeHostedStorageSmokeResult(result)}\n`)
}

if (process.argv[1]?.endsWith('hosted-storage-smoke.ts')) {
  main().catch((error: unknown) => {
    const sensitiveValues = [
      process.env.DATABASE_URL ?? '',
      process.env.REDIS_URL ?? '',
      process.env.KV_URL ?? '',
      process.env.KV_REST_API_URL ?? '',
      process.env.KV_REST_API_TOKEN ?? '',
      process.env.KV_REST_API_READ_ONLY_TOKEN ?? '',
    ]
    const safeError = sanitizeHostedStorageSmokeError(error, sensitiveValues)
    process.stderr.write(`${safeError.message}\n`)
    process.exit(1)
  })
}
