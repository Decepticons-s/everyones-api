import { describe, expect, test, vi } from 'vitest'

import {
  createAdminManualRouteAuditHooks,
  getAdminManualAuditLogLevel,
} from '@/modules/admin/admin-manual-route-audit-log'

describe('admin manual route audit log', () => {
  test('maps audit results to structured log levels', () => {
    expect(getAdminManualAuditLogLevel('succeeded')).toBe('info')
    expect(getAdminManualAuditLogLevel('failed')).toBe('error')
    expect(getAdminManualAuditLogLevel('unauthorized')).toBe('warn')
    expect(getAdminManualAuditLogLevel('invalid_request')).toBe('warn')
    expect(getAdminManualAuditLogLevel('rate_limited')).toBe('warn')
  })

  test('writes completion reconcile audit events without sensitive fields', () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const hooks = createAdminManualRouteAuditHooks('targetConnectorSessionId')

    try {
      hooks.onAuditEvent({
        action: 'admin_manual_completion_reconcile',
        result: 'failed',
        targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
        targetSupplierAccountId: '50000000-0000-0000-0000-000000000002',
        errorCode: 'supplier_connector_operation_failed',
      })

      expect(stdoutWrite).toHaveBeenCalledTimes(1)
      const logLine = String(stdoutWrite.mock.calls[0]?.[0])
      const parsed = JSON.parse(logLine)

      expect(parsed).toMatchObject({
        level: 'error',
        event: 'admin_manual_completion_reconcile',
        metadata: {
          result: 'failed',
          targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
          errorCode: 'supplier_connector_operation_failed',
        },
      })
      expect(parsed.metadata).not.toHaveProperty('targetSupplierAccountId')
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('writes health refresh audit failure events without unrelated target fields', () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const hooks = createAdminManualRouteAuditHooks('targetSupplierAccountId')

    try {
      hooks.onAuditFailure({
        action: 'admin_manual_health_refresh',
        failure: 'audit_hook_failed',
        attemptedResult: 'invalid_request',
        targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
        targetSupplierAccountId: '50000000-0000-0000-0000-000000000002',
        errorCode: 'invalid_request',
      })

      expect(stdoutWrite).toHaveBeenCalledTimes(1)
      const logLine = String(stdoutWrite.mock.calls[0]?.[0])
      const parsed = JSON.parse(logLine)

      expect(parsed).toMatchObject({
        level: 'warn',
        event: 'admin_manual_health_refresh',
        metadata: {
          failure: 'audit_hook_failed',
          attemptedResult: 'invalid_request',
          targetSupplierAccountId: '50000000-0000-0000-0000-000000000002',
          errorCode: 'invalid_request',
        },
      })
      expect(parsed.metadata).not.toHaveProperty('targetConnectorSessionId')
    } finally {
      stdoutWrite.mockRestore()
    }
  })
})
