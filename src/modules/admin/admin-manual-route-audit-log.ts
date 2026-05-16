import { type AdminManualAuditEvent, type AdminManualAuditFailureEvent } from './admin-manual-audit-event'
import { createStructuredLog, type LogLevel } from '../observability/logger'

export type AdminManualRouteAuditTargetField = 'targetConnectorSessionId' | 'targetSupplierAccountId'

export type AdminManualRouteAuditHooks = Readonly<{
  onAuditEvent: (event: AdminManualAuditEvent) => void
  onAuditFailure: (event: AdminManualAuditFailureEvent) => void
}>

export function getAdminManualAuditLogLevel(result: AdminManualAuditEvent['result']): LogLevel {
  return result === 'failed' ? 'error' : result === 'succeeded' ? 'info' : 'warn'
}

export function createAdminManualRouteAuditHooks(targetField: AdminManualRouteAuditTargetField): AdminManualRouteAuditHooks {
  return Object.freeze({
    onAuditEvent: (event: AdminManualAuditEvent): void => {
      process.stdout.write(
        `${createStructuredLog({
          level: getAdminManualAuditLogLevel(event.result),
          event: event.action,
          metadata: {
            result: event.result,
            [targetField]: event[targetField],
            errorCode: event.errorCode,
          },
        })}\n`,
      )
    },
    onAuditFailure: (event: AdminManualAuditFailureEvent): void => {
      process.stdout.write(
        `${createStructuredLog({
          level: 'warn',
          event: event.action,
          metadata: {
            failure: event.failure,
            attemptedResult: event.attemptedResult,
            [targetField]: event[targetField],
            errorCode: event.errorCode,
          },
        })}\n`,
      )
    },
  })
}
