import type { DatabaseClient } from './postgres'
import { migrations } from './migrations'

const migrationTableSql = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`

export type MigrationCheckResult = Readonly<{
  pendingMigrationIds: readonly string[]
}>

export async function applyMigrations(client: DatabaseClient): Promise<void> {
  await client.query('BEGIN')

  try {
    await client.query(migrationTableSql)
    const appliedMigrationIds = await getAppliedMigrationIds(client)

    for (const migration of migrations) {
      if (appliedMigrationIds.has(migration.id)) {
        continue
      }

      await executeSqlStatements(client, migration.up)
      await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id])
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function rollbackMigrations(client: DatabaseClient): Promise<void> {
  await client.query('BEGIN')

  try {
    await client.query(migrationTableSql)
    const appliedMigrationIds = await getAppliedMigrationIds(client)

    for (const migration of [...migrations].reverse()) {
      if (!appliedMigrationIds.has(migration.id)) {
        continue
      }

      await executeSqlStatements(client, migration.down)
      await client.query('DELETE FROM schema_migrations WHERE id = $1', [migration.id])
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function checkMigrations(client: DatabaseClient): Promise<MigrationCheckResult> {
  const tableExists = await client.query<{ exists: boolean }>(
    `
SELECT EXISTS (
  SELECT 1
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = 'schema_migrations'
) AS exists
`,
  )

  if (!tableExists.rows[0]?.exists) {
    return Object.freeze({ pendingMigrationIds: migrations.map((migration) => migration.id) })
  }

  const appliedMigrationIds = await getAppliedMigrationIds(client)
  const pendingMigrationIds = migrations.filter((migration) => !appliedMigrationIds.has(migration.id)).map((migration) => migration.id)

  return Object.freeze({ pendingMigrationIds })
}

async function getAppliedMigrationIds(client: DatabaseClient): Promise<Set<string>> {
  const result = await client.query<{ id: string }>('SELECT id FROM schema_migrations')

  return new Set(result.rows.map((row) => row.id))
}

async function executeSqlStatements(client: DatabaseClient, sql: string): Promise<void> {
  for (const statement of splitSqlStatements(sql)) {
    await client.query(statement)
  }
}

export function splitSqlStatements(sql: string): string[] {
  return sql
    .split(/;\s*(?=\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}
