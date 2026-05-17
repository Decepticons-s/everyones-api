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
      'buyer_api_keys',
      'gateway_requests',
      'model_catalog',
      'pool_tier_pricing',
      'roles',
      'route_attempts',
      'schema_migrations',
      'supplier_accounts',
      'supplier_connector_sessions',
      'supplier_quota_policies',
      'usage_events',
      'user_roles',
      'users',
      'wallet_transactions',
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
        'idx_buyer_api_keys_prefix_status',
        'idx_buyer_api_keys_active_prefix_unique',
        'idx_buyer_api_keys_user_created',
        'idx_gateway_requests_buyer_user',
        'idx_gateway_requests_supplier_user_created',
        'idx_route_attempts_gateway_request_created',
        'idx_supplier_accounts_id_user_provider',
        'idx_supplier_accounts_status_health_provider',
        'idx_supplier_accounts_supplier_user_created',
        'idx_supplier_accounts_supplier_user_role',
        'idx_supplier_connector_sessions_account_fk',
        'idx_supplier_connector_sessions_user_role',
        'idx_supplier_connector_sessions_user_status',
        'idx_supplier_quota_policies_account_status',
        'idx_usage_events_gateway_request_created',
        'idx_user_roles_role_id',
        'idx_wallet_transactions_gateway_request',
        'idx_wallet_transactions_wallet_created',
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

  test('enforces gateway request account ownership by user and provider', async () => {
    const database = await createMigratedDatabase()

    await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES
  ('10000000-0000-0000-0000-000000000411', 'owner-411@example.com', 'Owner 411', 'active'),
  ('10000000-0000-0000-0000-000000000412', 'other-412@example.com', 'Other 412', 'active')
`)

    await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES
  ('10000000-0000-0000-0000-000000000411', '00000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000412', '00000000-0000-0000-0000-000000000002')
`)

    await database.query(`
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at
)
VALUES (
  '40000000-0000-0000-0000-000000000411',
  '10000000-0000-0000-0000-000000000411',
  'openai',
  'mock',
  'mock-session-411',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z'
)
`)

    await database.query(`
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  account_label,
  connector_type,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000411',
  '40000000-0000-0000-0000-000000000411',
  '10000000-0000-0000-0000-000000000411',
  'openai',
  'Supplier Account 411',
  'cliproxy_sidecar',
  'cliproxy-account-411',
  'kms://supplier-account-411',
  'active',
  'healthy'
)
`)

    await expect(
      database.query(`
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  provider,
  model,
  status,
  started_at
)
VALUES (
  '50000000-0000-0000-0000-000000000411',
  '10000000-0000-0000-0000-000000000412',
  '20000000-0000-0000-0000-000000000411',
  'openai',
  'gpt-5.5',
  'started',
  '2026-04-27T00:00:00.000Z'
)
`),
    ).rejects.toThrow()
  })

  test('checks migration state without applying pending migrations', async () => {
    const database = new PGlite()

    const beforeApply = await checkMigrations(database as DatabaseClient)
    expect(beforeApply.pendingMigrationIds).toEqual([
      '0001_phase_1_foundation',
      '0002_supplier_connector_spike',
      '0003_supplier_completion_unknown',
      '0004_gateway_lifecycle_skeleton',
      '0005_gateway_lifecycle_client_aborted',
      '0006_buyer_api_keys',
      '0007_supplier_multi_provider',
      '0008_supplier_account_plan_tier',
      '0009_model_catalog_pool_tier',
      '0010_buyer_pool_selection',
      '0011_billing_step3',
      '0012_model_catalog_billing_ratios',
    ])

    await applyMigrations(database as DatabaseClient)

    const afterApply = await checkMigrations(database as DatabaseClient)
    expect(afterApply.pendingMigrationIds).toEqual([])
  })
})
