import { loadEnvConfig } from '@next/env'

import { createBillingRepository } from '@/modules/billing/billing-repository'
import { drainCLIProxyUsageQueue, settleSupplierPayoutsFromUsageRecords } from '@/modules/billing/usage-queue-consumer'
import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

loadEnvConfig(process.cwd())

const DEFAULT_USAGE_QUEUE_KEY = 'usage-queue'

async function main(): Promise<void> {
  const config = loadConfig()
  const queueKey = process.env.CLIPROXY_USAGE_QUEUE_KEY?.trim() || DEFAULT_USAGE_QUEUE_KEY
  const batch = await drainCLIProxyUsageQueue(config.redisUrl, queueKey)
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const results = await withDatabaseClient(pool, async (client) => {
      return await settleSupplierPayoutsFromUsageRecords({
        usageRecords: batch.records.map((item) => item.record),
        billingRepository: createBillingRepository(client),
        supplierRepository: createSupplierRepository(client),
      })
    })
    const settledRawItems = batch.records
      .filter((item, index) => results[index]?.status === 'settled' || results[index]?.status === 'already_settled' || results[index]?.status === 'skipped_failed' || results[index]?.status === 'invalid' || results[index]?.status === 'unmatched')
      .map((item) => item.raw)
    const ackedRawItems = [...batch.invalidRawItems, ...settledRawItems]

    await batch.ack(ackedRawItems)
    process.stdout.write(`${JSON.stringify({ processed: results.length, acked: ackedRawItems.length, results })}\n`)
  } finally {
    await pool.end()
    await batch.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'usage queue settlement failed'
  process.stderr.write(`${message}\n`)
  process.exit(1)
})
