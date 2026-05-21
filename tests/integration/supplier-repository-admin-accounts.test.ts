import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { applyMigrations } from '@/modules/database/migration-runner'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { toSupplierAccountView } from '@/modules/suppliers/supplier-service'

const openedDatabases: PGlite[] = []

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  openedDatabases.push(database)
  await applyMigrations(database as DatabaseClient)
  return database
}

afterEach(async () => {
  await Promise.all(openedDatabases.splice(0).map(async (database) => database.close()))
})

async function seedSupplierAccount(
  database: PGlite,
  input: Readonly<{
    userId: string
    sessionId: string
    accountId: string
    label: string
    planTier: string
    status: string
    healthState: string
    updatedAt: string
  }>,
): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ($1, $2, $3, 'active')
`,
    [input.userId, `${input.userId}@example.com`, input.label],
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
VALUES ($1, $2, 'openai', 'mock', $3, 'http://localhost/connect', 'completed', '2099-01-01T00:00:00.000Z', NOW())
`,
    [input.sessionId, input.userId, `session-${input.accountId}`],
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
  failure_count_recent,
  latency_ewma_ms,
  last_health_check_at,
  updated_at
)
VALUES ($1, $2, $3, 'openai', $4, $5, 'cliproxy_sidecar', $6, $6, 'kms://secret-ref', $7, $8, 2, 345, '2026-05-20T10:00:00.000Z', $9)
`,
    [input.accountId, input.sessionId, input.userId, input.planTier, input.label, `cliproxy-${input.accountId}`, input.status, input.healthState, input.updatedAt],
  )
}

describe('supplier repository admin account visibility', () => {
  test('lists recent supplier accounts for admin visibility without exposing credential refs in views', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    await seedSupplierAccount(database, {
      userId: '10000000-0000-4000-8000-000000000921',
      sessionId: '40000000-0000-4000-8000-000000000921',
      accountId: '20000000-0000-4000-8000-000000000921',
      label: 'Older Plus',
      planTier: 'plus',
      status: 'active',
      healthState: 'healthy',
      updatedAt: '2026-05-20T09:00:00.000Z',
    })
    await seedSupplierAccount(database, {
      userId: '10000000-0000-4000-8000-000000000922',
      sessionId: '40000000-0000-4000-8000-000000000922',
      accountId: '20000000-0000-4000-8000-000000000922',
      label: 'Recent Pro',
      planTier: 'pro',
      status: 'cooldown',
      healthState: 'cooldown',
      updatedAt: '2026-05-20T11:00:00.000Z',
    })

    const accounts = await repository.listAdminSupplierAccounts()
    const accountViews = accounts.map(toSupplierAccountView)

    expect(accountViews).toEqual([
      expect.objectContaining({
        id: '20000000-0000-4000-8000-000000000922',
        supplierUserId: '10000000-0000-4000-8000-000000000922',
        accountLabel: 'Recent Pro',
        planTier: 'pro',
        status: 'cooldown',
        healthState: 'cooldown',
        failureCountRecent: 2,
        latencyEwmaMs: 345,
      }),
      expect.objectContaining({
        id: '20000000-0000-4000-8000-000000000921',
        accountLabel: 'Older Plus',
        planTier: 'plus',
        status: 'active',
        healthState: 'healthy',
      }),
    ])
    expect(JSON.stringify(accountViews)).not.toContain('kms://secret-ref')
    expect(JSON.stringify(accountViews)).not.toContain('cliproxy-')
  })

  test('caps admin supplier account visibility to the most recent 50 accounts', async () => {
    const database = await createMigratedDatabase()
    const repository = createSupplierRepository(database as DatabaseClient)

    for (let index = 1; index <= 51; index += 1) {
      const suffix = index.toString().padStart(12, '0')
      await seedSupplierAccount(database, {
        userId: `10000000-0000-4000-8000-${suffix}`,
        sessionId: `40000000-0000-4000-8000-${suffix}`,
        accountId: `20000000-0000-4000-8000-${suffix}`,
        label: `Account ${index}`,
        planTier: 'plus',
        status: 'active',
        healthState: 'healthy',
        updatedAt: `2026-05-20T00:00:${index.toString().padStart(2, '0')}.000Z`,
      })
    }

    const accounts = await repository.listAdminSupplierAccounts()

    expect(accounts).toHaveLength(50)
    expect(accounts[0]!.id).toBe('20000000-0000-4000-8000-000000000051')
    expect(accounts.at(-1)!.id).toBe('20000000-0000-4000-8000-000000000002')
  })
})
