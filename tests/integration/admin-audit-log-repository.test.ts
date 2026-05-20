import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { createAdminAuditLogRepository } from '@/modules/admin/admin-audit-log-repository'
import type { DatabaseClient } from '@/modules/database/postgres'
import { applyMigrations } from '@/modules/database/migration-runner'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

describe('admin audit log repository', () => {
  test('lists recent audit logs without exposing metadata or emails', async () => {
    const db = await createMigratedDatabase()
    await db.query(
      `INSERT INTO users (id, email, display_name, status)
       VALUES ('10000000-0000-4000-8000-000000000951', 'admin-secret@test.com', 'admin-secret@test.com', 'active')`,
    )
    await db.query(
      `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, metadata, created_at)
       VALUES
         ('90000000-0000-4000-8000-000000000951', '10000000-0000-4000-8000-000000000951', 'admin_manual_health_refresh', 'supplier_account', '20000000-0000-4000-8000-000000000951', '{"credential":"kms://secret-ref","email":"admin-secret@test.com"}'::jsonb, '2026-05-20T10:00:00.000Z'),
         ('90000000-0000-4000-8000-000000000952', NULL, 'admin_manual_completion_reconcile', 'connector_session', '30000000-0000-4000-8000-000000000951', '{"token":"hidden"}'::jsonb, '2026-05-20T11:00:00.000Z')`,
    )
    const repository = createAdminAuditLogRepository(db as DatabaseClient)

    const logs = await repository.listAdminAuditLogs()

    expect(logs).toEqual([
      Object.freeze({
        id: '90000000-0000-4000-8000-000000000952',
        actorUserId: null,
        actorDisplayName: null,
        action: 'admin_manual_completion_reconcile',
        targetType: 'connector_session',
        targetId: '30000000-0000-4000-8000-000000000951',
        createdAt: '2026-05-20T11:00:00.000Z',
      }),
      Object.freeze({
        id: '90000000-0000-4000-8000-000000000951',
        actorUserId: '10000000-0000-4000-8000-000000000951',
        actorDisplayName: 'User',
        action: 'admin_manual_health_refresh',
        targetType: 'supplier_account',
        targetId: '20000000-0000-4000-8000-000000000951',
        createdAt: '2026-05-20T10:00:00.000Z',
      }),
    ])
    expect(JSON.stringify(logs)).not.toContain('admin-secret@test.com')
    expect(JSON.stringify(logs)).not.toContain('kms://secret-ref')
    expect(JSON.stringify(logs)).not.toContain('metadata')
    expect(Object.isFrozen(logs)).toBe(true)
    expect(logs.every((log) => Object.isFrozen(log))).toBe(true)
  })

  test('caps audit log visibility to the most recent 50 rows', async () => {
    const db = await createMigratedDatabase()

    for (let index = 1; index <= 51; index += 1) {
      const suffix = index.toString().padStart(12, '0')
      await db.query(
        `INSERT INTO audit_logs (id, action, target_type, target_id, metadata, created_at)
         VALUES ($1, 'admin_manual_health_refresh', 'supplier_account', $2, '{}'::jsonb, $3)`,
        [
          `90000000-0000-4000-8000-${suffix}`,
          `20000000-0000-4000-8000-${suffix}`,
          `2026-05-20T00:00:${index.toString().padStart(2, '0')}.000Z`,
        ],
      )
    }
    const repository = createAdminAuditLogRepository(db as DatabaseClient)

    const logs = await repository.listAdminAuditLogs()

    expect(logs).toHaveLength(50)
    expect(logs[0]!.id).toBe('90000000-0000-4000-8000-000000000051')
    expect(logs.at(-1)!.id).toBe('90000000-0000-4000-8000-000000000002')
  })
})
