import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { migrations } from '@/modules/database/migrations'
import { applyMigrations, rollbackMigrations, splitSqlStatements } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

describe('migration rollback', () => {
  test('rewrites client_aborted usage events to legacy upstream_failed during 0005 down', async () => {
    const database = new PGlite()
    await applyMigrations(database as DatabaseClient)

    await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000451', 'rollback-451@example.com', 'Rollback 451', 'active')
`)
    await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000451', '00000000-0000-0000-0000-000000000002')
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
  '40000000-0000-0000-0000-000000000451',
  '10000000-0000-0000-0000-000000000451',
  'openai',
  'mock',
  'mock-session-451',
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
  '20000000-0000-0000-0000-000000000451',
  '40000000-0000-0000-0000-000000000451',
  '10000000-0000-0000-0000-000000000451',
  'openai',
  'Supplier Account 451',
  'cliproxy_sidecar',
  'cliproxy-account-451',
  'cliproxy-account-451',
  'kms://supplier-account-451',
  'active',
  'healthy'
)
`)
    await database.query(`
INSERT INTO gateway_requests (id, supplier_user_id, supplier_account_id, provider, model, status, started_at, failed_at)
VALUES ('50000000-0000-0000-0000-000000000451', '10000000-0000-0000-0000-000000000451', '20000000-0000-0000-0000-000000000451', 'openai', 'gpt-5.5', 'client_aborted', '2026-04-27T00:00:00.000Z', '2026-04-27T00:00:00.001Z')
`)
    await database.query(`
INSERT INTO route_attempts (id, gateway_request_id, connector_type, status, routed_at, failed_at)
VALUES ('60000000-0000-0000-0000-000000000451', '50000000-0000-0000-0000-000000000451', 'cliproxy_sidecar', 'client_aborted', '2026-04-27T00:00:00.000Z', '2026-04-27T00:00:00.001Z')
`)
    await database.query(`
INSERT INTO usage_events (id, gateway_request_id, route_attempt_id, event_type, occurred_at, payload)
VALUES ('70000000-0000-0000-0000-000000000451', '50000000-0000-0000-0000-000000000451', '60000000-0000-0000-0000-000000000451', 'client_aborted', '2026-04-27T00:00:00.001Z', '{}'::jsonb)
`)

    const migration0005 = migrations.find((migration) => migration.id === '0005_gateway_lifecycle_client_aborted')
    if (!migration0005) {
      throw new Error('0005 migration not found')
    }

    await database.query('BEGIN')
    for (const statement of splitSqlStatements(migration0005.down)) {
      await database.query(statement)
    }
    await database.query('COMMIT')

    const usageEvents = await database.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM usage_events WHERE id = '70000000-0000-0000-0000-000000000451'",
    )
    expect(usageEvents.rows).toEqual([
      {
        event_type: 'upstream_failed',
        payload: { legacyEventType: 'clientAborted' },
      },
    ])
  })

  test('drops Phase 1 baseline tables and migration state', async () => {
    const database = new PGlite()

    await applyMigrations(database as DatabaseClient)
    await rollbackMigrations(database as DatabaseClient)

    const result = await database.query<{ table_name: string }>(
      `
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name
`,
    )

    expect(result.rows.map((row) => row.table_name)).toEqual(['schema_migrations'])

    const migrationState = await database.query<{ id: string }>('SELECT id FROM schema_migrations')
    expect(migrationState.rows).toEqual([])
  })
})
