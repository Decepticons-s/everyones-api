import Redis from 'ioredis'

import type { BillingRepository } from '@/modules/billing/billing-repository'
import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'

export type CLIProxyUsageRecord = Readonly<{
  requestId: string
  authIndex: string
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  failed: boolean
}>

export type DrainedCLIProxyUsageRecord = Readonly<{
  raw: string
  record: CLIProxyUsageRecord
}>

export type DrainedCLIProxyUsageBatch = Readonly<{
  records: readonly DrainedCLIProxyUsageRecord[]
  invalidRawItems: readonly string[]
  ack: (rawItems: readonly string[]) => Promise<void>
  close: () => Promise<void>
}>

export type UsageSettlementResult = Readonly<{
  requestId: string
  status: 'settled' | 'unmatched' | 'already_settled' | 'skipped_failed' | 'invalid' | 'not_eligible'
}>

export type UsageQueueConsumerDependencies = Readonly<{
  usageRecords: readonly CLIProxyUsageRecord[]
  billingRepository: Pick<BillingRepository, 'creditSupplierShareForUsage'>
  supplierRepository: Pick<
    SupplierRepository,
    'findGatewayRequestBillingAttributionByUpstreamRequestId' | 'findSupplierAccountByConnectorAccountRef' | 'markGatewayRequestSupplierPayoutUnmatched'
  >
}>

type RawCLIProxyUsageRecord = Readonly<Record<string, unknown>>
type UsageQueueRedisClient = Readonly<{
  connect: () => Promise<unknown>
  eval: (script: string, keyCount: 2, queueKey: string, processingKey: string) => Promise<readonly string[]>
  lrem: (key: string, count: number, value: string) => Promise<unknown>
  disconnect: () => unknown
}>

const USAGE_QUEUE_REDIS_TIMEOUT_MS = 5_000
const MAX_USAGE_VALUE = 1_000_000_000

export async function settleSupplierPayoutsFromUsageRecords(
  dependencies: UsageQueueConsumerDependencies,
): Promise<readonly UsageSettlementResult[]> {
  const results: UsageSettlementResult[] = []

  for (const usageRecord of dependencies.usageRecords) {
    results.push(await settleSupplierPayoutFromUsageRecord(dependencies, usageRecord))
  }

  return Object.freeze(results)
}

export async function drainCLIProxyUsageQueue(
  redisUrl: string,
  queueKey = 'usage-queue',
  createRedisClient: (redisUrl: string) => UsageQueueRedisClient = createDefaultUsageQueueRedisClient,
): Promise<DrainedCLIProxyUsageBatch> {
  const redis = createRedisClient(redisUrl)
  const processingKey = `${queueKey}:processing`

  try {
    await redis.connect()
    const rawItems = await redis.eval(
      `
local processing_items = redis.call('LRANGE', KEYS[2], 0, -1)
local queued_items = redis.call('LRANGE', KEYS[1], 0, -1)
if #queued_items > 0 then
  for i, item in ipairs(queued_items) do
    redis.call('RPUSH', KEYS[2], item)
  end
  redis.call('LTRIM', KEYS[1], #queued_items, -1)
end
for i, item in ipairs(queued_items) do
  table.insert(processing_items, item)
end
return processing_items
`,
      2,
      queueKey,
      processingKey,
    )
    const parsedItems = rawItems.map((raw) => Object.freeze({ raw, record: parseCLIProxyUsageRecord(raw) }))
    const records = parsedItems.flatMap((item) => (item.record ? [Object.freeze({ raw: item.raw, record: item.record })] : []))
    const invalidRawItems = parsedItems.flatMap((item) => (item.record ? [] : [item.raw]))

    return Object.freeze({
      records: Object.freeze(records),
      invalidRawItems: Object.freeze(invalidRawItems),
      ack: async (rawItemsToAck) => {
        for (const raw of rawItemsToAck) {
          await redis.lrem(processingKey, 1, raw)
        }
      },
      close: async () => {
        redis.disconnect()
      },
    })
  } catch (error) {
    redis.disconnect()
    throw error
  }
}

function createDefaultUsageQueueRedisClient(redisUrl: string): UsageQueueRedisClient {
  const redis = new Redis(redisUrl, {
    commandTimeout: USAGE_QUEUE_REDIS_TIMEOUT_MS,
    connectTimeout: USAGE_QUEUE_REDIS_TIMEOUT_MS,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
  })
  redis.on('error', () => undefined)

  return Object.freeze({
    connect: async () => redis.connect(),
    eval: async (script, keyCount, queueKey, processingKey) => {
      const result = await redis.eval(script, keyCount, queueKey, processingKey)
      return Array.isArray(result) ? Object.freeze(result.map(String)) : Object.freeze([])
    },
    lrem: async (key, count, value) => redis.lrem(key, count, value),
    disconnect: () => redis.disconnect(),
  })
}

async function settleSupplierPayoutFromUsageRecord(
  dependencies: UsageQueueConsumerDependencies,
  usageRecord: CLIProxyUsageRecord,
): Promise<UsageSettlementResult> {
  const requestId = usageRecord.requestId.trim()
  const authIndex = usageRecord.authIndex.trim()

  if (
    requestId.length === 0 ||
    authIndex.length === 0 ||
    usageRecord.provider.trim().length === 0 ||
    usageRecord.model.trim().length === 0 ||
    !isValidUsageTokens(usageRecord.inputTokens, usageRecord.outputTokens)
  ) {
    return Object.freeze({ requestId, status: 'invalid' })
  }

  if (usageRecord.failed) {
    return Object.freeze({ requestId, status: 'skipped_failed' })
  }

  const gatewayRequest = await dependencies.supplierRepository.findGatewayRequestBillingAttributionByUpstreamRequestId(requestId)

  if (!gatewayRequest) {
    return Object.freeze({ requestId, status: 'unmatched' })
  }

  if (gatewayRequest.supplierPayoutState === 'settled') {
    return Object.freeze({ requestId, status: 'already_settled' })
  }

  if (gatewayRequest.supplierPayoutState === 'unmatched') {
    return Object.freeze({ requestId, status: 'unmatched' })
  }

  const supplierAccount = await dependencies.supplierRepository.findSupplierAccountByConnectorAccountRef(authIndex)

  if (usageRecord.provider !== gatewayRequest.provider || usageRecord.model !== gatewayRequest.model) {
    return Object.freeze({ requestId, status: 'invalid' })
  }

  if (!supplierAccount || supplierAccount.provider !== gatewayRequest.provider || supplierAccount.planTier !== gatewayRequest.selectedTier) {
    await dependencies.supplierRepository.markGatewayRequestSupplierPayoutUnmatched(gatewayRequest.id)
    return Object.freeze({ requestId, status: 'unmatched' })
  }

  const creditResult = await dependencies.billingRepository.creditSupplierShareForUsage(
    Object.freeze({
      supplierUserId: supplierAccount.supplierUserId,
      tier: gatewayRequest.selectedTier,
      model: gatewayRequest.model,
      inputTokens: usageRecord.inputTokens,
      outputTokens: usageRecord.outputTokens,
      gatewayRequestId: gatewayRequest.id,
    }),
  )

  return Object.freeze({ requestId, status: creditResult })
}

export function parseCLIProxyUsageRecord(rawJson: string): CLIProxyUsageRecord | null {
  let parsed: unknown

  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }

  const rawRecord = parsed as RawCLIProxyUsageRecord
  const requestId = readString(rawRecord, 'request_id') || readString(rawRecord, 'requestId')
  const authIndex = readString(rawRecord, 'auth_index') || readString(rawRecord, 'authIndex') || readString(rawRecord, 'auth_id') || readString(rawRecord, 'authId')
  const provider = readString(rawRecord, 'provider')
  const model = readString(rawRecord, 'model')
  const inputTokens = readNumber(rawRecord, 'input_tokens') ?? readNumber(rawRecord, 'inputTokens') ?? readNumber(rawRecord, 'prompt_tokens')
  const outputTokens = readNumber(rawRecord, 'output_tokens') ?? readNumber(rawRecord, 'outputTokens') ?? readNumber(rawRecord, 'completion_tokens')
  const failed = rawRecord.failed === undefined ? false : rawRecord.failed

  if (typeof failed !== 'boolean' || inputTokens === null || outputTokens === null) {
    return null
  }

  if (requestId.trim().length === 0 || authIndex.trim().length === 0) {
    return null
  }

  return Object.freeze({
    requestId,
    authIndex,
    provider,
    model,
    inputTokens,
    outputTokens,
    failed,
  })
}

function readString(record: RawCLIProxyUsageRecord, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value : ''
}

function readNumber(record: RawCLIProxyUsageRecord, key: string): number | null {
  const value = record[key]

  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value
  }

  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10)
    return Number.isSafeInteger(parsed) ? parsed : null
  }

  return null
}

function isValidUsageTokens(inputTokens: number, outputTokens: number): boolean {
  return (
    Number.isSafeInteger(inputTokens) &&
    inputTokens >= 0 &&
    inputTokens <= MAX_USAGE_VALUE &&
    Number.isSafeInteger(outputTokens) &&
    outputTokens >= 0 &&
    outputTokens <= MAX_USAGE_VALUE
  )
}
