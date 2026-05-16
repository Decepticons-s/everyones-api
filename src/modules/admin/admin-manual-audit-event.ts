export const ADMIN_MANUAL_AUDIT_HOOK_TIMEOUT_MS = 250

export type AdminManualAuditAction = 'admin_manual_completion_reconcile' | 'admin_manual_health_refresh'

export type AdminManualAuditResult = 'unauthorized' | 'invalid_request' | 'rate_limited' | 'succeeded' | 'failed'

export type AdminManualAuditEvent = Readonly<{
  action: AdminManualAuditAction
  result: AdminManualAuditResult
  targetConnectorSessionId?: string
  targetSupplierAccountId?: string
  errorCode?: string
}>

export type AdminManualAuditFailureEvent = Readonly<{
  action: AdminManualAuditAction
  failure: 'audit_hook_failed'
  attemptedResult: AdminManualAuditResult
  targetConnectorSessionId?: string
  targetSupplierAccountId?: string
  errorCode?: string
}>

export interface AdminManualAuditDependencies<AuditEvent extends AdminManualAuditEvent = AdminManualAuditEvent> {
  onAuditEvent?: (event: AuditEvent) => Promise<void> | void
  onAuditFailure?: (event: AdminManualAuditFailureEvent) => Promise<void> | void
}

export async function emitAdminManualAuditEvent<AuditEvent extends AdminManualAuditEvent>(
  dependencies: AdminManualAuditDependencies<AuditEvent>,
  event: AuditEvent,
): Promise<void> {
  if (!dependencies.onAuditEvent) {
    return
  }

  try {
    await withAuditHookTimeout(dependencies.onAuditEvent(event))
  } catch {
    if (!dependencies.onAuditFailure) {
      return
    }

    try {
      await withAuditHookTimeout(dependencies.onAuditFailure(createAdminManualAuditFailureEvent(event)))
    } catch {
      writeAuditFailureHookFallbackTelemetry(event)
      return
    }
  }
}

function createAdminManualAuditFailureEvent(event: AdminManualAuditEvent): AdminManualAuditFailureEvent {
  return Object.freeze({
    action: event.action,
    failure: 'audit_hook_failed',
    attemptedResult: event.result,
    ...(event.targetConnectorSessionId ? { targetConnectorSessionId: event.targetConnectorSessionId } : {}),
    ...(event.targetSupplierAccountId ? { targetSupplierAccountId: event.targetSupplierAccountId } : {}),
    ...(event.errorCode ? { errorCode: event.errorCode } : {}),
  })
}

function writeAuditFailureHookFallbackTelemetry(event: AdminManualAuditEvent): void {
  process.stderr.write(
    JSON.stringify({
      event: 'admin_manual_audit_failure_hook_failed',
      action: event.action,
      attemptedResult: event.result,
      errorCode: event.errorCode,
    }) + '\n',
  )
}

async function withAuditHookTimeout(hookResult: Promise<void> | void): Promise<void> {
  if (!hookResult) {
    return
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined

  try {
    await Promise.race([
      hookResult,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('admin_manual_audit_hook_timeout')), ADMIN_MANUAL_AUDIT_HOOK_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
  }
}
