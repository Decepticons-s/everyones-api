import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { applyMigrations, rollbackMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

describe('migration rollback', () => {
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
