import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { migrations } from '@/modules/database/migrations'
import { applyMigrations, checkMigrations, splitSqlStatements } from '@/modules/database/migration-runner'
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
        'idx_gateway_requests_buyer_api_key_started',
        'idx_gateway_requests_buyer_started',
        'idx_gateway_requests_buyer_user',
        'idx_gateway_requests_execution_session_id',
        'idx_gateway_requests_selected_auth_id_started',
        'idx_gateway_requests_started_at',
        'idx_gateway_requests_supplier_started',
        'idx_gateway_requests_supplier_user_created',
        'idx_route_attempts_gateway_request_created',
        'idx_supplier_accounts_admin_updated',
        'idx_supplier_accounts_id_user_provider',
        'idx_supplier_accounts_availability_tier_cooldown',
        'idx_supplier_accounts_provider_auth_id_unique',
        'idx_supplier_accounts_routable_tier_weight',
        'idx_supplier_accounts_selector_tier_provider_weight',
        'idx_supplier_accounts_status_health_provider',
        'idx_supplier_accounts_supplier_user_created',
        'idx_supplier_accounts_supplier_user_role',
        'idx_supplier_connector_sessions_account_fk',
        'idx_supplier_connector_sessions_user_role',
        'idx_supplier_connector_sessions_user_status',
        'idx_supplier_quota_policies_account_status',
        'idx_usage_events_gateway_event_occurred',
        'idx_usage_events_gateway_request_created',
        'idx_user_roles_role_id',
        'idx_wallet_transactions_buyer_history',
        'idx_wallet_transactions_buyer_request_charge_recent',
        'idx_wallet_transactions_gateway_reason_created',
        'idx_wallet_transactions_gateway_request',
        'idx_wallet_transactions_request_charge_once',
        'idx_wallet_transactions_supplier_payout_once',
        'idx_wallet_transactions_supplier_payout_recent',
        'idx_wallet_transactions_wallet_created',
        'idx_wallets_admin_overview_active_usd_type',
        'idx_wallets_admin_updated',
        'idx_wallets_user_id',
      ]),
    )
  })

  test('creates buyer transaction read indexes with expected definitions', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('idx_wallet_transactions_buyer_history', 'idx_wallet_transactions_buyer_request_charge_recent')
ORDER BY indexname
`,
    )

    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]!.indexname).toBe('idx_wallet_transactions_buyer_history')
    expect(result.rows[0]!.indexdef).toContain('wallet_id, created_at DESC, id DESC')
    expect(result.rows[1]!.indexname).toBe('idx_wallet_transactions_buyer_request_charge_recent')
    expect(result.rows[1]!.indexdef).toContain('wallet_id, created_at DESC, id DESC')
    expect(result.rows[1]!.indexdef).toContain("reason = 'request_charge'")
    expect(result.rows[1]!.indexdef).toContain('amount_usd_cents < 0')
  })

  test('creates supplier account selector indexes with expected definitions', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('idx_supplier_accounts_selector_tier_provider_weight', 'idx_supplier_accounts_availability_tier_cooldown')
ORDER BY indexname
`,
    )

    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]!.indexname).toBe('idx_supplier_accounts_availability_tier_cooldown')
    expect(result.rows[0]!.indexdef).toContain('plan_tier, cooldown_until')
    expect(result.rows[0]!.indexdef).toContain("status = 'active'")
    expect(result.rows[0]!.indexdef).toContain('route_weight > 0')
    expect(result.rows[1]!.indexname).toBe('idx_supplier_accounts_selector_tier_provider_weight')
    expect(result.rows[1]!.indexdef).toContain('plan_tier, provider, route_weight DESC, created_at, id')
    expect(result.rows[1]!.indexdef).toContain('auth_id')
    expect(result.rows[1]!.indexdef).toContain('cooldown_until')
    expect(result.rows[1]!.indexdef).toContain("health_state = ANY")
  })

  test('creates gateway request auth session attribution indexes with expected definitions', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('idx_gateway_requests_execution_session_id', 'idx_gateway_requests_selected_auth_id_started')
ORDER BY indexname
`,
    )

    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]!.indexname).toBe('idx_gateway_requests_execution_session_id')
    expect(result.rows[0]!.indexdef).toContain('execution_session_id')
    expect(result.rows[0]!.indexdef).toContain('execution_session_id IS NOT NULL')
    expect(result.rows[1]!.indexname).toBe('idx_gateway_requests_selected_auth_id_started')
    expect(result.rows[1]!.indexdef).toContain('selected_auth_id, started_at DESC, id DESC')
    expect(result.rows[1]!.indexdef).toContain('selected_auth_id IS NOT NULL')
  })

  test('hardens supplier earnings read indexes and share percentages', async () => {
    const database = await createMigratedDatabase()
    const indexResult = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_wallet_transactions_supplier_payout_recent'
`,
    )

    expect(indexResult.rows).toHaveLength(1)
    expect(indexResult.rows[0]!.indexdef).toContain('wallet_id, created_at DESC, id DESC')
    expect(indexResult.rows[0]!.indexdef).toContain("reason = 'supplier_payout'")
    expect(indexResult.rows[0]!.indexdef).toContain('amount_usd_cents > 0')

    await database.query("UPDATE pool_tier_pricing SET supplier_share_pct = 0 WHERE tier = 'plus'")
    await expect(
      database.query("UPDATE pool_tier_pricing SET supplier_share_pct = -1 WHERE tier = 'plus'"),
    ).rejects.toThrow()
    await expect(
      database.query("UPDATE pool_tier_pricing SET supplier_share_pct = 100 WHERE tier = 'plus'"),
    ).rejects.toThrow()
  })

  test('creates supplier recent session read index with expected definition', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_gateway_requests_supplier_started'
`,
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.indexdef).toContain('supplier_user_id, started_at DESC, id DESC')
  })

  test('creates admin supplier account visibility index with expected definition', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_supplier_accounts_admin_updated'
`,
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.indexdef).toContain('updated_at DESC, id DESC')
  })

  test('creates admin wallet visibility index with expected definition', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_wallets_admin_updated'
`,
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.indexdef).toContain('updated_at DESC, id DESC')
    expect(result.rows[0]!.indexdef).toContain("currency = 'USD'")
  })

  test('creates admin overview aggregate indexes with expected definitions', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('idx_gateway_requests_started_at', 'idx_wallets_admin_overview_active_usd_type')
ORDER BY indexname
`,
    )

    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]!.indexname).toBe('idx_gateway_requests_started_at')
    expect(result.rows[0]!.indexdef).toContain('started_at DESC')
    expect(result.rows[1]!.indexname).toBe('idx_wallets_admin_overview_active_usd_type')
    expect(result.rows[1]!.indexdef).toContain('wallet_type')
    expect(result.rows[1]!.indexdef).toContain("currency = 'USD'")
    expect(result.rows[1]!.indexdef).toContain("status = 'active'")
  })

  test('creates admin buyer usage join index with expected definition', async () => {
    const database = await createMigratedDatabase()
    const result = await database.query<{ indexname: string; indexdef: string }>(
      `
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_gateway_requests_buyer_api_key_started'
`,
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.indexdef).toContain('buyer_api_key_id, started_at DESC, id DESC')
    expect(result.rows[0]!.indexdef).toContain('buyer_api_key_id IS NOT NULL')
  })

  test('seeds buyer supplier and admin roles idempotently', async () => {
    const database = await createMigratedDatabase()
    await applyMigrations(database as DatabaseClient)

    const result = await database.query<{ name: string }>('SELECT name FROM roles ORDER BY name')

    expect(result.rows.map((row) => row.name)).toEqual(['admin', 'buyer', 'supplier'])
  })

  test('adds gateway request upstream attribution columns', async () => {
    const database = await createMigratedDatabase()

    await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000413', 'owner-413@example.com', 'Owner 413', 'active')
`)
    await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000413', '00000000-0000-0000-0000-000000000002')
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
  '40000000-0000-0000-0000-000000000413',
  '10000000-0000-0000-0000-000000000413',
  'openai',
  'mock',
  'mock-session-413',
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
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000413',
  '40000000-0000-0000-0000-000000000413',
  '10000000-0000-0000-0000-000000000413',
  'openai',
  'Supplier Account 413',
  'cliproxy_sidecar',
  'cliproxy-account-413',
  'cliproxy-account-413',
  'kms://supplier-account-413',
  'active',
  'healthy'
)
`)
    await database.query(`
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  provider,
  model,
  status,
  started_at,
  upstream_request_id,
  selected_auth_id,
  execution_session_id
)
VALUES (
  '50000000-0000-0000-0000-000000000413',
  '10000000-0000-0000-0000-000000000413',
  '20000000-0000-0000-0000-000000000413',
  'openai',
  'gpt-5.5',
  'started',
  '2026-04-27T00:00:00.000Z',
  'upstream-413',
  'cliproxy-account-413',
  'execution-session-413'
)
`)
    await database.query(`
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES
  ('80000000-0000-0000-0000-000000000413', '10000000-0000-0000-0000-000000000413', 'buyer_cash', 'USD', 'active', 1000),
  ('80000000-0000-0000-0000-000000000414', '10000000-0000-0000-0000-000000000413', 'supplier_payable', 'USD', 'active', 0)
`)
    await database.query(`
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES
  ('90000000-0000-0000-0000-000000000413', '80000000-0000-0000-0000-000000000413', -7, 993, 'request_charge', '50000000-0000-0000-0000-000000000413'),
  ('90000000-0000-0000-0000-000000000414', '80000000-0000-0000-0000-000000000414', 4, 4, 'supplier_payout', '50000000-0000-0000-0000-000000000413')
`)

    await expect(
      database.query(`
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ('90000000-0000-0000-0000-000000000415', '80000000-0000-0000-0000-000000000413', -7, 986, 'request_charge', '50000000-0000-0000-0000-000000000413')
`),
    ).rejects.toThrow()
    await expect(
      database.query(`
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES ('90000000-0000-0000-0000-000000000416', '80000000-0000-0000-0000-000000000414', 4, 8, 'supplier_payout', '50000000-0000-0000-0000-000000000413')
`),
    ).rejects.toThrow()

    const gatewayRows = await database.query<{
      upstream_request_id: string
      supplier_payout_state: string
      selected_auth_id: string | null
      execution_session_id: string | null
    }>(
      `SELECT upstream_request_id, supplier_payout_state, selected_auth_id, execution_session_id FROM gateway_requests WHERE id = '50000000-0000-0000-0000-000000000413'`,
    )
    expect(gatewayRows.rows).toEqual([
      {
        upstream_request_id: 'upstream-413',
        supplier_payout_state: 'pending',
        selected_auth_id: 'cliproxy-account-413',
        execution_session_id: 'execution-session-413',
      },
    ])

    await database.query(
      `UPDATE gateway_requests SET supplier_payout_state = 'settled' WHERE id = '50000000-0000-0000-0000-000000000413'`,
    )
    await database.query(
      `UPDATE gateway_requests SET supplier_payout_state = 'unmatched' WHERE id = '50000000-0000-0000-0000-000000000413'`,
    )
    await expect(
      database.query(
        `UPDATE gateway_requests SET supplier_payout_state = 'credited_preselected' WHERE id = '50000000-0000-0000-0000-000000000413'`,
      ),
    ).rejects.toThrow()
    await expect(
      database.query(
        `UPDATE gateway_requests SET selected_tier = 'invalid-tier' WHERE id = '50000000-0000-0000-0000-000000000413'`,
      ),
    ).rejects.toThrow()
    await expect(
      database.query(
        `UPDATE gateway_requests SET selected_auth_id = '   ' WHERE id = '50000000-0000-0000-0000-000000000413'`,
      ),
    ).rejects.toThrow()
    await expect(
      database.query(
        `UPDATE gateway_requests SET execution_session_id = '' WHERE id = '50000000-0000-0000-0000-000000000413'`,
      ),
    ).rejects.toThrow()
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
  auth_id,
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
      '0013_gateway_request_upstream_attribution',
      '0014_gateway_request_selected_tier',
      '0015_buyer_session_read_indexes',
      '0016_buyer_transaction_read_indexes',
      '0017_supplier_earnings_read_hardening',
      '0018_supplier_session_read_indexes',
      '0019_admin_supplier_account_visibility_indexes',
      '0020_admin_wallet_visibility_indexes',
      '0021_admin_overview_aggregate_indexes',
      '0022_admin_buyer_usage_indexes',
      '0023_supplier_account_router_authority',
      '0024_supplier_account_selector_indexes',
      '0025_gateway_request_auth_session_attribution',
      '0026_supplier_constraint_repair',
      '0027_normalize_prolite_supplier_plan_tier',
      '0028_backfill_dual_buyer_supplier_accounts',
    ])

    await applyMigrations(database as DatabaseClient)

    const afterApply = await checkMigrations(database as DatabaseClient)
    expect(afterApply.pendingMigrationIds).toEqual([])
  })

  test('normalizes existing ProLite supplier account plan tiers into the pro pool tier', async () => {
    const database = new PGlite()
    const migrationsBeforeProLiteNormalization = migrations.filter((migration) => migration.id !== '0027_normalize_prolite_supplier_plan_tier')

    await database.query('BEGIN')
    try {
      await database.query('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())')
      for (const migration of migrationsBeforeProLiteNormalization) {
        for (const statement of splitSqlStatements(migration.up)) {
          await database.query(statement)
        }
        await database.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id])
      }
      await database.query('COMMIT')
    } catch (error) {
      await database.query('ROLLBACK')
      throw error
    }

    await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-4000-8000-000000000927', 'prolite-supplier@example.com', 'ProLite Supplier', 'active')
`)
    await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-4000-8000-000000000927', '00000000-0000-0000-0000-000000000002')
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
  expires_at,
  completed_at
)
VALUES (
  '40000000-0000-4000-8000-000000000927',
  '10000000-0000-4000-8000-000000000927',
  'openai',
  'cliproxy_sidecar',
  'prolite-session',
  'http://localhost/connect',
  'completed',
  '2099-01-01T00:00:00.000Z',
  NOW()
)
`)
    await database.query(`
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
  health_state
)
VALUES (
  '20000000-0000-4000-8000-000000000927',
  '40000000-0000-4000-8000-000000000927',
  '10000000-0000-4000-8000-000000000927',
  'openai',
  'ProLite',
  'ProLite OpenAI',
  'cliproxy_sidecar',
  'prolite-auth',
  'prolite-auth',
  'kms://test',
  'active',
  'healthy'
)
`)

    await applyMigrations(database as DatabaseClient)

    const accounts = await database.query<{ plan_tier: string | null }>(
      "SELECT plan_tier FROM supplier_accounts WHERE id = '20000000-0000-4000-8000-000000000927'",
    )
    const applied = await checkMigrations(database as DatabaseClient)

    expect(accounts.rows[0]).toEqual({ plan_tier: 'pro' })
    expect(applied.pendingMigrationIds).toEqual([])
  })

  test('backfills existing buyer or supplier users into dual-role marketplace accounts', async () => {
    const database = new PGlite()
    const migrationsBeforeDualRoleBackfill = migrations.filter((migration) => migration.id !== '0028_backfill_dual_buyer_supplier_accounts')

    await database.query('BEGIN')
    try {
      await database.query('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())')
      for (const migration of migrationsBeforeDualRoleBackfill) {
        for (const statement of splitSqlStatements(migration.up)) {
          await database.query(statement)
        }
        await database.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id])
      }
      await database.query('COMMIT')
    } catch (error) {
      await database.query('ROLLBACK')
      throw error
    }

    await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES
  ('10000000-0000-4000-8000-000000000928', 'buyer-only@example.com', 'Buyer Only', 'active'),
  ('10000000-0000-4000-8000-000000000929', 'supplier-only@example.com', 'Supplier Only', 'active'),
  ('10000000-0000-4000-8000-000000000930', 'admin-only@example.com', 'Admin Only', 'active')
`)
    await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES
  ('10000000-0000-4000-8000-000000000928', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-4000-8000-000000000929', '00000000-0000-0000-0000-000000000002'),
  ('10000000-0000-4000-8000-000000000930', '00000000-0000-0000-0000-000000000003')
`)
    await database.query(`
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES
  ('20000000-0000-4000-8000-000000000928', '10000000-0000-4000-8000-000000000928', 'buyer_cash', 'USD', 'active', 1200),
  ('20000000-0000-4000-8000-000000000929', '10000000-0000-4000-8000-000000000929', 'supplier_payable', 'USD', 'active', 3400)
`)

    await applyMigrations(database as DatabaseClient)

    const roleResult = await database.query<{ email: string; roles: string }>(`
SELECT users.email, STRING_AGG(roles.name, ',' ORDER BY roles.name) AS roles
FROM users
JOIN user_roles ON user_roles.user_id = users.id
JOIN roles ON roles.id = user_roles.role_id
WHERE users.email IN ('buyer-only@example.com', 'supplier-only@example.com', 'admin-only@example.com')
GROUP BY users.email
ORDER BY users.email
`)
    expect(roleResult.rows).toEqual([
      { email: 'admin-only@example.com', roles: 'admin' },
      { email: 'buyer-only@example.com', roles: 'buyer,supplier' },
      { email: 'supplier-only@example.com', roles: 'buyer,supplier' },
    ])

    const walletResult = await database.query<{ email: string; wallets: string | null }>(`
SELECT users.email, STRING_AGG(wallets.wallet_type || ':' || wallets.balance_usd_cents::text, ',' ORDER BY wallets.wallet_type) AS wallets
FROM users
LEFT JOIN wallets ON wallets.user_id = users.id
WHERE users.email IN ('buyer-only@example.com', 'supplier-only@example.com', 'admin-only@example.com')
GROUP BY users.email
ORDER BY users.email
`)
    expect(walletResult.rows).toEqual([
      { email: 'admin-only@example.com', wallets: null },
      { email: 'buyer-only@example.com', wallets: 'buyer_cash:1200,supplier_payable:0' },
      { email: 'supplier-only@example.com', wallets: 'buyer_cash:0,supplier_payable:3400' },
    ])

    const applied = await checkMigrations(database as DatabaseClient)
    expect(applied.pendingMigrationIds).toEqual([])
  })
})
