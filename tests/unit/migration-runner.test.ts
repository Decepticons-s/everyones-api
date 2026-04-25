import { describe, expect, test, vi } from 'vitest'

import { applyMigrations, splitSqlStatements } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'

describe('migration runner', () => {
  test('splits migration SQL into executable statements', () => {
    expect(splitSqlStatements('CREATE TABLE one (id TEXT);\nCREATE TABLE two (id TEXT);\n')).toEqual([
      'CREATE TABLE one (id TEXT)',
      'CREATE TABLE two (id TEXT)',
    ])
  })

  test('rolls back when migration application fails', async () => {
    const query: DatabaseClient['query'] = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('migration failed'))
      .mockResolvedValueOnce({ rows: [] })
    const client: DatabaseClient = { query }

    await expect(applyMigrations(client)).rejects.toThrow('migration failed')
    expect(query).toHaveBeenCalledWith('BEGIN')
    expect(query).toHaveBeenCalledWith('ROLLBACK')
  })
})
