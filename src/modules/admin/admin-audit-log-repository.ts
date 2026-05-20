import type { DatabaseClient } from '@/modules/database/postgres'

export type AdminAuditLogView = Readonly<{
  id: string
  actorUserId: string | null
  actorDisplayName: string | null
  action: string
  targetType: string
  targetId: string | null
  createdAt: string
}>

export type AdminAuditLogRepository = Readonly<{
  listAdminAuditLogs: () => Promise<readonly AdminAuditLogView[]>
}>

type AdminAuditLogRow = Readonly<{
  id: string
  actor_user_id: string | null
  actor_display_name: string | null
  action: string
  target_type: string
  target_id: string | null
  created_at: string | Date
}>

const ADMIN_AUDIT_LOG_LIMIT = 50
const EMAIL_ADDRESS_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/i
const REDACTED_ACTOR_DISPLAY_NAME = 'User'

export function createAdminAuditLogRepository(client: DatabaseClient): AdminAuditLogRepository {
  return Object.freeze({
    listAdminAuditLogs: async () => {
      const result = await client.query<AdminAuditLogRow>(
        `
SELECT
  audit_logs.id,
  audit_logs.actor_user_id,
  users.display_name AS actor_display_name,
  audit_logs.action,
  audit_logs.target_type,
  audit_logs.target_id,
  audit_logs.created_at
FROM audit_logs
LEFT JOIN users ON users.id = audit_logs.actor_user_id
ORDER BY audit_logs.created_at DESC, audit_logs.id DESC
LIMIT $1
`,
        [ADMIN_AUDIT_LOG_LIMIT],
      )

      return Object.freeze(result.rows.map(mapAdminAuditLogRow))
    },
  })
}

function mapAdminAuditLogRow(row: AdminAuditLogRow): AdminAuditLogView {
  return Object.freeze({
    id: row.id,
    actorUserId: row.actor_user_id,
    actorDisplayName: getSafeActorDisplayName(row.actor_display_name),
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    createdAt: toIsoString(row.created_at),
  })
}

function getSafeActorDisplayName(displayName: string | null): string | null {
  if (displayName === null) {
    return null
  }

  return EMAIL_ADDRESS_PATTERN.test(displayName) ? REDACTED_ACTOR_DISPLAY_NAME : displayName
}

function toIsoString(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()

  if (!Number.isFinite(timestamp)) {
    throw new Error('admin_audit_log_repository_invalid_date')
  }

  return date.toISOString()
}
