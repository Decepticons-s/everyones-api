import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import type { SupportedSupplierProvider } from '@/modules/connector/supplier-connector'
import type { DatabaseClient } from '@/modules/database/postgres'
import { applyMigrations } from '@/modules/database/migration-runner'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

const openedDatabases: PGlite[] = []

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  openedDatabases.push(database)
  await applyMigrations(database as DatabaseClient)
  return database
}

afterEach(async () => {
  await Promise.all(
    openedDatabases.splice(0).map(async (database) => {
      await database.close()
    }),
  )
})

async function seedSupplier(
  database: PGlite,
  input: Readonly<{
    userId: string
    sessionId: string
    accountId: string
    planTier: string
    healthState: string
    provider?: SupportedSupplierProvider
    routeWeight?: number
    cooldownUntil?: string | null
  }>,
): Promise<void> {
  const provider = input.provider ?? 'openai'

  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
    [input.userId, `${input.userId}@example.com`, `Supplier ${input.planTier}`],
  )

  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ($1, '00000000-0000-0000-0000-000000000002')
`,
    [input.userId],
  )

  await database.query(
    `
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at,
  completed_at
)
VALUES ($1, $2, $3, 'mock', $4, 'http://localhost/connect', 'completed', '2099-01-01T00:00:00.000Z', NOW())
`,
    [input.sessionId, input.userId, provider, `session-${input.accountId}`],
  )

  await database.query(
    `
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  plan_tier,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state,
  cooldown_until,
  route_weight
)
VALUES ($1, $2, $3, $4, $5, $6, 'cliproxy_sidecar', $7, $8, 'kms://test', 'active', $9, $10, $11)
`,
    [
      input.accountId,
      input.sessionId,
      input.userId,
      provider,
      input.planTier,
      `Account ${input.planTier}`,
      `auth-${input.accountId}`,
      `cliproxy-${input.accountId}`,
      input.healthState,
      input.cooldownUntil ?? null,
      input.routeWeight ?? 100,
    ],
  )
}

describe('supplier repository buyer pool availability', () => {
  test('lists active tier pricing with healthy supplier account counts', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000701',
      sessionId: '40000000-0000-4000-8000-000000000701',
      accountId: '20000000-0000-4000-8000-000000000701',
      planTier: 'plus',
      healthState: 'healthy',
    })
    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000702',
      sessionId: '40000000-0000-4000-8000-000000000702',
      accountId: '20000000-0000-4000-8000-000000000702',
      planTier: 'pro',
      healthState: 'degraded',
    })
    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000703',
      sessionId: '40000000-0000-4000-8000-000000000703',
      accountId: '20000000-0000-4000-8000-000000000703',
      planTier: 'max',
      healthState: 'unhealthy',
    })

    const pools = await repository.listBuyerPoolAvailability()

    expect(pools).toEqual([
      { tier: 'plus', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 1, status: 'active' },
      { tier: 'pro', inputUsdCentsPer1k: 2, outputUsdCentsPer1k: 5, availableAccountCount: 1, status: 'active' },
      { tier: 'max', inputUsdCentsPer1k: 3, outputUsdCentsPer1k: 8, availableAccountCount: 0, status: 'idle' },
    ])
    expect(Object.isFrozen(pools)).toBe(true)
    expect(pools.every((pool) => Object.isFrozen(pool))).toBe(true)
  })

  test('prefers the highest route weight when selecting a routable account for a tier and model', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000704',
      sessionId: '40000000-0000-4000-8000-000000000704',
      accountId: '20000000-0000-4000-8000-000000000704',
      planTier: 'plus',
      healthState: 'healthy',
      routeWeight: 100,
    })
    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000705',
      sessionId: '40000000-0000-4000-8000-000000000705',
      accountId: '20000000-0000-4000-8000-000000000705',
      planTier: 'plus',
      healthState: 'healthy',
      routeWeight: 300,
    })

    const selected = await repository.findOneRoutableSupplierAccountForTier(
      Object.freeze({ tier: 'plus', model: 'gpt-5.5' }),
    )

    expect(selected).toEqual({
      supplierUserId: '10000000-0000-4000-8000-000000000705',
      supplierAccountId: '20000000-0000-4000-8000-000000000705',
      authId: 'auth-20000000-0000-4000-8000-000000000705',
    })
  })

  test('fails closed without cross-tier fallback or active model support', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000706',
      sessionId: '40000000-0000-4000-8000-000000000706',
      accountId: '20000000-0000-4000-8000-000000000706',
      planTier: 'plus',
      healthState: 'healthy',
    })

    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000707',
      sessionId: '40000000-0000-4000-8000-000000000707',
      accountId: '20000000-0000-4000-8000-000000000707',
      planTier: 'plus',
      healthState: 'healthy',
      provider: 'anthropic',
      routeWeight: 500,
    })

    await expect(repository.findOneRoutableSupplierAccountForTier(Object.freeze({ tier: 'pro', model: 'gpt-5.5' }))).resolves.toBeNull()
    await expect(repository.findOneRoutableSupplierAccountForTier(Object.freeze({ tier: 'plus', model: 'unknown-model' }))).resolves.toBeNull()
  })

  test('excludes cooldown accounts and prefers healthy accounts before weight', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000708',
      sessionId: '40000000-0000-4000-8000-000000000708',
      accountId: '20000000-0000-4000-8000-000000000708',
      planTier: 'plus',
      healthState: 'degraded',
      routeWeight: 500,
    })
    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000709',
      sessionId: '40000000-0000-4000-8000-000000000709',
      accountId: '20000000-0000-4000-8000-000000000709',
      planTier: 'plus',
      healthState: 'healthy',
      routeWeight: 100,
    })
    await seedSupplier(database, {
      userId: '10000000-0000-4000-8000-000000000710',
      sessionId: '40000000-0000-4000-8000-000000000710',
      accountId: '20000000-0000-4000-8000-000000000710',
      planTier: 'plus',
      healthState: 'healthy',
      routeWeight: 900,
      cooldownUntil: '2099-01-01T00:00:00.000Z',
    })

    const selected = await repository.findOneRoutableSupplierAccountForTier(
      Object.freeze({ tier: 'plus', model: 'gpt-5.5' }),
    )

    expect(selected).toEqual({
      supplierUserId: '10000000-0000-4000-8000-000000000709',
      supplierAccountId: '20000000-0000-4000-8000-000000000709',
      authId: 'auth-20000000-0000-4000-8000-000000000709',
    })
  })
})
