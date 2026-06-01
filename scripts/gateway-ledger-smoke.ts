import { loadEnvConfig } from '@next/env'

import { loadConfig } from '@/config/env'
import { createBuyerApiKeyDisplayPrefix, verifyBuyerApiKey } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyVerificationRecord } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient, type DatabaseClient } from '@/modules/database/postgres'

type GatewayLedgerSmokeCheck =
  | Readonly<{ name: 'buyer-key'; status: 'ok'; keyPrefix: string; selectedTier: string }>
  | Readonly<{
    name: 'gateway-ledger'
    status: 'ok'
    gatewayRequestId: string
    buyerChargeUsdCents: number
    supplierPayoutState: 'settled'
    supplierPayoutUsdCents: number
  }>

export type GatewayLedgerSmokeEnv = Readonly<{
  buyerBaseUrl: string
  buyerApiKey: string
  smokeModel: string
  smokePrompt: string
  pollAttempts: number
  pollIntervalMs: number
}>

export type GatewayLedgerSmokeResult = Readonly<{
  status: 'ok'
  checks: readonly GatewayLedgerSmokeCheck[]
  nextStep: string
}>

type GatewayLedgerSmokeDependencies = Readonly<{
  env: GatewayLedgerSmokeEnv
  databaseClient: DatabaseClient
  fetch?: typeof fetch
  sleep?: (durationMs: number) => Promise<void>
}>

type DatabaseNowRow = Readonly<{
  baseline_at: Date | string
}>

type LedgerObservationRow = Readonly<{
  id: string
  status: string
  supplier_payout_state: 'pending' | 'settled' | 'unmatched'
  usage_received_count: string | number
  completed_event_count: string | number
  buyer_charge_usd_cents: string | number
  supplier_payout_usd_cents: string | number
}>

type LedgerObservation = Readonly<{
  gatewayRequestId: string
  status: string
  supplierPayoutState: 'pending' | 'settled' | 'unmatched'
  usageReceivedCount: number
  completedEventCount: number
  buyerChargeUsdCents: number
  supplierPayoutUsdCents: number
}>

const DEFAULT_LEDGER_SMOKE_PROMPT = 'Reply exactly: ledger-smoke-ok'
const DEFAULT_POLL_ATTEMPTS = 10
const DEFAULT_POLL_INTERVAL_MS = 500
const REQUEST_TIMEOUT_MS = 45_000
const MAX_RESPONSE_BODY_BYTES = 128 * 1024
const NEXT_STEP_MESSAGE = 'Ledger smoke passed: this buyer key produced a completed request, buyer charge, and settled supplier payout state.'

export function readGatewayLedgerSmokeEnv(env: Readonly<Record<string, string | undefined>> = process.env): GatewayLedgerSmokeEnv {
  const buyerBaseUrl = readRequiredEnvValue(env, 'BUYER_BASE_URL')
  const buyerApiKey = readRequiredEnvValue(env, 'BUYER_API_KEY')
  const smokeModel = readRequiredEnvValue(env, 'SMOKE_MODEL')

  assertSafeBearerToken(buyerApiKey, 'BUYER_API_KEY')

  return Object.freeze({
    buyerBaseUrl: normalizeBuyerBaseUrl(buyerBaseUrl),
    buyerApiKey,
    smokeModel,
    smokePrompt: (env.LEDGER_SMOKE_PROMPT ?? DEFAULT_LEDGER_SMOKE_PROMPT).trim() || DEFAULT_LEDGER_SMOKE_PROMPT,
    pollAttempts: readPositiveIntegerEnv(env, 'LEDGER_SMOKE_POLL_ATTEMPTS', DEFAULT_POLL_ATTEMPTS, 30),
    pollIntervalMs: readPositiveIntegerEnv(env, 'LEDGER_SMOKE_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS, 5_000),
  })
}

export async function runGatewayLedgerSmoke(dependencies: GatewayLedgerSmokeDependencies): Promise<GatewayLedgerSmokeResult> {
  const fetchImplementation = dependencies.fetch ?? fetch
  const sleep = dependencies.sleep ?? sleepFor
  const keyPrefix = createBuyerApiKeyDisplayPrefix(dependencies.env.buyerApiKey)
  const buyerKey = await findVerifiedBuyerKey(dependencies.databaseClient, keyPrefix, dependencies.env.buyerApiKey)
  const baseline = await readDatabaseNow(dependencies.databaseClient)

  await executeLedgerSmokeRequest(fetchImplementation, dependencies.env)

  const observation = await waitForSettledLedgerObservation(
    dependencies.databaseClient,
    buyerKey.id,
    baseline,
    dependencies.env.pollAttempts,
    dependencies.env.pollIntervalMs,
    sleep,
  )

  return Object.freeze({
    status: 'ok' as const,
    checks: Object.freeze([
      Object.freeze({
        name: 'buyer-key' as const,
        status: 'ok' as const,
        keyPrefix: buyerKey.keyPrefix,
        selectedTier: buyerKey.selectedTier,
      }),
      Object.freeze({
        name: 'gateway-ledger' as const,
        status: 'ok' as const,
        gatewayRequestId: observation.gatewayRequestId,
        buyerChargeUsdCents: observation.buyerChargeUsdCents,
        supplierPayoutState: 'settled' as const,
        supplierPayoutUsdCents: observation.supplierPayoutUsdCents,
      }),
    ]),
    nextStep: NEXT_STEP_MESSAGE,
  })
}

export function serializeGatewayLedgerSmokeResult(result: GatewayLedgerSmokeResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizeGatewayLedgerSmokeError(error: unknown, sensitiveValues: readonly string[]): Error {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const exactRedactedMessage = sensitiveValues
    .filter((value) => value.length > 0)
    .reduce((message, sensitiveValue) => message.replaceAll(sensitiveValue, '[REDACTED]'), rawMessage)

  return new Error(
    exactRedactedMessage
      .replace(/eak_[A-Za-z0-9_-]+/g, '[REDACTED]')
      .replace(/postgres(?:ql)?:\/\/[^\s"'`<>]+/giu, '[REDACTED]')
      .replace(/authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/gi, '[REDACTED]'),
  )
}

async function findVerifiedBuyerKey(client: DatabaseClient, keyPrefix: string, buyerApiKey: string): Promise<BuyerApiKeyVerificationRecord> {
  const repository = createBuyerApiKeyRepository(client)
  const record = await repository.findActiveForVerificationByPrefix(keyPrefix)

  if (!record) {
    throw new Error('gateway_ledger_smoke_buyer_key_not_found')
  }

  if (!await verifyBuyerApiKey(buyerApiKey, record.keyHash)) {
    throw new Error('gateway_ledger_smoke_buyer_key_not_found')
  }

  return record
}

async function readDatabaseNow(client: DatabaseClient): Promise<string> {
  const result = await client.query<DatabaseNowRow>('SELECT NOW() AS baseline_at')
  const baseline = result.rows[0]?.baseline_at

  if (!baseline) {
    throw new Error('gateway_ledger_smoke_database_time_unavailable')
  }

  return toIsoString(baseline)
}

async function executeLedgerSmokeRequest(fetchImplementation: typeof fetch, env: GatewayLedgerSmokeEnv): Promise<void> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({
      authorization: `Bearer ${env.buyerApiKey}`,
      accept: 'application/json',
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      messages: [{ role: 'user', content: env.smokePrompt }],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('gateway_ledger_smoke_gateway_request_failed')
  }

  const body = await readJson(response)
  if (!isPlainObject(body) || body.object !== 'chat.completion' || !Array.isArray(body.choices) || body.choices.length === 0) {
    throw new Error('gateway_ledger_smoke_gateway_response_unexpected')
  }
}

async function waitForSettledLedgerObservation(
  client: DatabaseClient,
  buyerApiKeyId: string,
  baseline: string,
  pollAttempts: number,
  pollIntervalMs: number,
  sleep: (durationMs: number) => Promise<void>,
): Promise<LedgerObservation> {
  let latestObservation: LedgerObservation | null = null

  for (let attempt = 1; attempt <= pollAttempts; attempt += 1) {
    const observation = await findLatestLedgerObservation(client, buyerApiKeyId, baseline)
    latestObservation = observation ?? latestObservation

    if (observation && isSettledLedgerObservation(observation)) {
      return observation
    }

    if (attempt < pollAttempts) {
      await sleep(pollIntervalMs)
    }
  }

  const suffix = latestObservation
    ? ` latest status=${latestObservation.status} payout=${latestObservation.supplierPayoutState} charge=${latestObservation.buyerChargeUsdCents}`
    : ''
  throw new Error(`gateway_ledger_smoke_ledger_not_settled${suffix}`)
}

async function findLatestLedgerObservation(client: DatabaseClient, buyerApiKeyId: string, baseline: string): Promise<LedgerObservation | null> {
  const result = await client.query<LedgerObservationRow>(
    `
SELECT
  gateway_requests.id,
  gateway_requests.status,
  gateway_requests.supplier_payout_state,
  (
    SELECT COUNT(*)::text
    FROM usage_events
    WHERE usage_events.gateway_request_id = gateway_requests.id
      AND usage_events.event_type = 'usage_received'
  ) AS usage_received_count,
  (
    SELECT COUNT(*)::text
    FROM usage_events
    WHERE usage_events.gateway_request_id = gateway_requests.id
      AND usage_events.event_type = 'completed'
  ) AS completed_event_count,
  (
    SELECT COALESCE(ABS(SUM(wallet_transactions.amount_usd_cents)), 0)::text
    FROM wallet_transactions
    WHERE wallet_transactions.gateway_request_id = gateway_requests.id
      AND wallet_transactions.reason = 'request_charge'
      AND wallet_transactions.amount_usd_cents < 0
  ) AS buyer_charge_usd_cents,
  (
    SELECT COALESCE(SUM(wallet_transactions.amount_usd_cents), 0)::text
    FROM wallet_transactions
    WHERE wallet_transactions.gateway_request_id = gateway_requests.id
      AND wallet_transactions.reason = 'supplier_payout'
      AND wallet_transactions.amount_usd_cents > 0
  ) AS supplier_payout_usd_cents
FROM gateway_requests
WHERE gateway_requests.buyer_api_key_id = $1
  AND gateway_requests.created_at >= $2::timestamptz
ORDER BY gateway_requests.created_at DESC, gateway_requests.id DESC
LIMIT 1
`,
    [buyerApiKeyId, baseline],
  )
  const row = result.rows[0]

  return row ? mapLedgerObservationRow(row) : null
}

function mapLedgerObservationRow(row: LedgerObservationRow): LedgerObservation {
  return Object.freeze({
    gatewayRequestId: row.id,
    status: row.status,
    supplierPayoutState: row.supplier_payout_state,
    usageReceivedCount: toSafeInteger(row.usage_received_count),
    completedEventCount: toSafeInteger(row.completed_event_count),
    buyerChargeUsdCents: toSafeInteger(row.buyer_charge_usd_cents),
    supplierPayoutUsdCents: toSafeInteger(row.supplier_payout_usd_cents),
  })
}

function isSettledLedgerObservation(observation: LedgerObservation): boolean {
  return (
    observation.status === 'completed' &&
    observation.supplierPayoutState === 'settled' &&
    observation.usageReceivedCount > 0 &&
    observation.completedEventCount > 0 &&
    observation.buyerChargeUsdCents > 0 &&
    observation.supplierPayoutUsdCents >= 0
  )
}

async function request(fetchImplementation: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const abortController = new AbortController()
  const timeout = setTimeout(() => abortController.abort(), REQUEST_TIMEOUT_MS)

  try {
    return await fetchImplementation(url, Object.freeze({ ...init, signal: abortController.signal }))
  } finally {
    clearTimeout(timeout)
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await readBoundedResponseText(response)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('gateway_ledger_smoke_invalid_json_response')
  }
}

async function readBoundedResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let receivedBytes = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }

    if (value) {
      receivedBytes += value.byteLength
      if (receivedBytes > MAX_RESPONSE_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw new Error('gateway_ledger_smoke_response_too_large')
      }
      chunks.push(value)
    }
  }

  return new TextDecoder().decode(concatUint8Arrays(chunks, receivedBytes))
}

function concatUint8Arrays(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const result = new Uint8Array(totalBytes)
  let offset = 0

  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }

  return result
}

function readRequiredEnvValue(env: Readonly<Record<string, string | undefined>>, name: 'BUYER_BASE_URL' | 'BUYER_API_KEY' | 'SMOKE_MODEL'): string {
  const value = (env[name] ?? '').trim()
  if (!value) {
    throw new Error(`${name} is required.`)
  }

  return value
}

function readPositiveIntegerEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: 'LEDGER_SMOKE_POLL_ATTEMPTS' | 'LEDGER_SMOKE_POLL_INTERVAL_MS',
  fallback: number,
  max: number,
): number {
  const rawValue = (env[name] ?? '').trim()
  if (!rawValue) {
    return fallback
  }

  if (!/^\d+$/.test(rawValue)) {
    throw new Error(`${name} must be a positive integer.`)
  }

  const value = Number.parseInt(rawValue, 10)
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`${name} must be between 1 and ${max}.`)
  }

  return value
}

function normalizeBuyerBaseUrl(rawBaseUrl: string): string {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawBaseUrl)
  } catch {
    throw new Error('BUYER_BASE_URL must be a valid URL.')
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('BUYER_BASE_URL must use HTTP or HTTPS.')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('BUYER_BASE_URL must not include credentials, query, or hash.')
  }

  const normalizedPathname = parsedUrl.pathname.replace(/\/+$/, '')
  if (!normalizedPathname) {
    throw new Error('BUYER_BASE_URL must include the API prefix, for example https://app.example.com/api/v1.')
  }
  parsedUrl.pathname = normalizedPathname

  return parsedUrl.toString().replace(/\/$/, '')
}

function assertSafeBearerToken(value: string, envName: string): void {
  if (value !== value.trim() || /[\r\n]/u.test(value)) {
    throw new Error(`${envName} is invalid.`)
  }
}

function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()
  if (!Number.isFinite(timestamp)) {
    throw new Error('gateway_ledger_smoke_invalid_timestamp')
  }

  return date.toISOString()
}

function toSafeInteger(value: string | number): number {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : value

  if (!Number.isSafeInteger(parsed)) {
    throw new Error('gateway_ledger_smoke_invalid_number')
  }

  return parsed
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sleepFor(durationMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, durationMs)
  })
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const config = loadConfig()
  const env = readGatewayLedgerSmokeEnv()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const result = await withDatabaseClient(pool, async (client) => runGatewayLedgerSmoke({ env, databaseClient: client }))
    process.stdout.write(`${serializeGatewayLedgerSmokeResult(result)}\n`)
  } finally {
    await pool.end()
  }
}

if (process.argv[1]?.endsWith('gateway-ledger-smoke.ts')) {
  main().catch((error: unknown) => {
    const safeError = sanitizeGatewayLedgerSmokeError(error, [process.env.BUYER_API_KEY ?? '', process.env.DATABASE_URL ?? ''])
    process.stderr.write(`${safeError.message}\n`)
    process.exit(1)
  })
}
