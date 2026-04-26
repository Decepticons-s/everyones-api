import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { applyMigrations, checkMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

describe('database migrations', () => {
  test('creates foundation and supplier connector spike tables with migration state', async () => {
    const database = await createMigratedDatabase()

    const result = await database.query<{ table_name: string }>(
      `
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name
`,
    )

    expect(result.rows.map((row) => row.table_name)).toEqual([
      'audit_logs',
      'model_catalog',
      'roles',
      'schema_migrations',
      'supplier_accounts',
      'supplier_connector_sessions',
      'supplier_quota_policies',
      'user_roles',
      'users',
      'wallets',
    ])
  })

  test('creates Phase 1 foreign key indexes', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string }>(
      `
SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY indexname
`,
    )

    expect(result.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'idx_audit_logs_actor_user_id',
        'idx_audit_logs_created_at',
        'idx_supplier_accounts_status_health_provider',
        'idx_supplier_accounts_supplier_user_created',
        'idx_supplier_accounts_supplier_user_role',
        'idx_supplier_connector_sessions_account_fk',
        'idx_supplier_connector_sessions_user_role',
        'idx_supplier_connector_sessions_user_status',
        'idx_supplier_quota_policies_account_status',
        'idx_user_roles_role_id',
        'idx_wallets_user_id',
      ]),
    )
  })

  test('seeds buyer supplier and admin roles idempotently', async () => {
    const database = await createMigratedDatabase()
    await applyMigrations(database as DatabaseClient)

    const result = await database.query<{ name: string }>('SELECT name FROM roles ORDER BY name')

    expect(result.rows.map((row) => row.name)).toEqual(['admin', 'buyer', 'supplier'])
  })

  test('checks migration state without applying pending migrations', async () => {
    const database = new PGlite()

    const beforeApply = await checkMigrations(database as DatabaseClient)
    expect(beforeApply.pendingMigrationIds).toEqual(['0001_phase_1_foundation', '0002_supplier_connector_spike', '0003_supplier_completion_unknown'])

    await applyMigrations(database as DatabaseClient)

    const afterApply = await checkMigrations(database as DatabaseClient)
    expect(afterApply.pendingMigrationIds).toEqual([])
  })
})
