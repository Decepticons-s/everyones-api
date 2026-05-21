import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function createSupplierUser(database: PGlite): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000201', 'supplier@example.com', 'Supplier', 'active')
`,
  )
  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000002')
`,
  )
}

async function createSupplierAccount(database: PGlite): Promise<void> {
  await createSupplierUser(database)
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
  expires_at
)
VALUES (
  '40000000-0000-0000-0000-000000000201',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-201',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z'
)
`,
  )
  await database.query(
    `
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
  health_state,
  route_weight
)
VALUES (
  '20000000-0000-0000-0000-000000000201',
  '40000000-0000-0000-0000-000000000201',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'Supplier Test Account',
  'cliproxy_sidecar',
  'cliproxy-account-201',
  'cliproxy-account-201',
  'kms://supplier-account-201',
  'pending_connection',
  'unknown',
  100
)
`,
  )
}

describe('supplier Phase 2 schema', () => {
  test('creates supplier account, quota policy, and connector session tables', async () => {
    const database = await createMigratedDatabase()

    const result = await database.query<{ table_name: string }>(
      `
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('supplier_accounts', 'supplier_quota_policies', 'supplier_connector_sessions')
ORDER BY table_name
`,
    )

    expect(result.rows.map((row) => row.table_name)).toEqual(['supplier_accounts', 'supplier_connector_sessions', 'supplier_quota_policies'])
  })

  test('requires supplier account router authority facts', async () => {
    const database = await createMigratedDatabase()
    await createSupplierAccount(database)

    const result = await database.query<{ auth_id: string; route_weight: number }>(
      `
SELECT auth_id, route_weight
FROM supplier_accounts
WHERE id = '20000000-0000-0000-0000-000000000201'
`,
    )

    expect(result.rows[0]).toEqual({ auth_id: 'cliproxy-account-201', route_weight: 100 })
    await expect(
      database.query(
        `UPDATE supplier_accounts SET auth_id = '' WHERE id = '20000000-0000-0000-0000-000000000201'`,
      ),
    ).rejects.toThrow()
    await expect(
      database.query(
        `UPDATE supplier_accounts SET route_weight = 0 WHERE id = '20000000-0000-0000-0000-000000000201'`,
      ),
    ).rejects.toThrow()
  })

  test('requires supplier role membership for connector sessions', async () => {
    const database = await createMigratedDatabase()
    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000205', 'buyer-only@example.com', 'Buyer Only', 'active')
`,
    )

    await expect(
      database.query(
        `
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
  '40000000-0000-0000-0000-000000000205',
  '10000000-0000-0000-0000-000000000205',
  'openai',
  'mock',
  'mock-session-buyer-only',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z'
)
`,
      ),
    ).rejects.toThrow()
  })

  test('enforces supplier account status and health enumerations', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)

    await expect(
      database.query(
        `
INSERT INTO supplier_accounts (
  id,
  supplier_user_id,
  provider,
  account_label,
  connector_type,
  connector_account_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000202',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'Invalid Supplier Account',
  'cliproxy_sidecar',
  'cliproxy-account-202',
  'active_without_connection',
  'healthy'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
        `
INSERT INTO supplier_accounts (
  id,
  supplier_user_id,
  provider,
  account_label,
  connector_type,
  connector_account_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000204',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'Invalid Connector Type Account',
  'clean_room',
  'cliproxy-account-204',
  'connected',
  'healthy'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
        `
INSERT INTO supplier_accounts (
  id,
  supplier_user_id,
  provider,
  account_label,
  connector_type,
  connector_account_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000203',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'Invalid Health Account',
  'cliproxy_sidecar',
  'cliproxy-account-203',
  'connected',
  'secretly_healthy'
)
`,
      ),
    ).rejects.toThrow()
  })

  test('enforces sellable quota percentage bounds and one active policy per account', async () => {
    const database = await createMigratedDatabase()
    await createSupplierAccount(database)

    await database.query(
      `
INSERT INTO supplier_quota_policies (
  id,
  supplier_account_id,
  policy_version,
  sellable_percentage,
  period_type,
  status
)
VALUES (
  '30000000-0000-0000-0000-000000000201',
  '20000000-0000-0000-0000-000000000201',
  1,
  75,
  'monthly',
  'active'
)
`,
    )

    await expect(
      database.query(
        `
INSERT INTO supplier_quota_policies (
  id,
  supplier_account_id,
  policy_version,
  sellable_percentage,
  period_type,
  status
)
VALUES (
  '30000000-0000-0000-0000-000000000202',
  '20000000-0000-0000-0000-000000000201',
  2,
  125,
  'monthly',
  'draft'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
        `
INSERT INTO supplier_quota_policies (
  id,
  supplier_account_id,
  policy_version,
  sellable_percentage,
  period_type,
  status
)
VALUES (
  '30000000-0000-0000-0000-000000000203',
  '20000000-0000-0000-0000-000000000201',
  2,
  60,
  'monthly',
  'active'
)
`,
      ),
    ).rejects.toThrow()
  })

  test('enforces connector session state field consistency', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)

    await expect(
      database.query(
        `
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
  '40000000-0000-0000-0000-000000000201',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-invalid-completed-at',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'completed',
  '2099-01-01T00:00:00.000Z'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
        `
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
  '40000000-0000-0000-0000-000000000202',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-invalid-completing-fields',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'completing',
  '2099-01-01T00:00:00.000Z'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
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
  completion_reservation_token,
  completion_reserved_until
)
VALUES (
  '40000000-0000-0000-0000-000000000203',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-invalid-pending-fields',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z',
  '50000000-0000-0000-0000-000000000203',
  '2099-01-01T00:00:00.000Z'
)
`,
      ),
    ).rejects.toThrow()

    await expect(
      database.query(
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
  completion_reservation_token,
  completion_reserved_until
)
VALUES (
  '40000000-0000-0000-0000-000000000204',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-invalid-unknown-fields',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'completion_unknown',
  '2099-01-01T00:00:00.000Z',
  '50000000-0000-0000-0000-000000000204',
  '2099-01-01T00:00:00.000Z'
)
`,
      ),
    ).rejects.toThrow()
  })

  test('rejects partially populated connector session reservation fields', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)

    await expect(
      database.query(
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
  completion_reservation_token
)
VALUES (
  '40000000-0000-0000-0000-000000000203',
  '10000000-0000-0000-0000-000000000201',
  'openai',
  'mock',
  'mock-session-203',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z',
  '50000000-0000-0000-0000-000000000203'
)
`,
      ),
    ).rejects.toThrow()
  })

  test('requires quota policies to reference an existing supplier account', async () => {
    const database = await createMigratedDatabase()

    await expect(
      database.query(
        `
INSERT INTO supplier_quota_policies (
  id,
  supplier_account_id,
  policy_version,
  sellable_percentage,
  period_type,
  status
)
VALUES (
  '30000000-0000-0000-0000-000000000204',
  '20000000-0000-0000-0000-000000000999',
  1,
  50,
  'monthly',
  'active'
)
`,
      ),
    ).rejects.toThrow()
  })
})
