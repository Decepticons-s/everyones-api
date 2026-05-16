import { describe, expect, test, vi } from 'vitest'

import { ADMIN_MANUAL_AUDIT_HOOK_TIMEOUT_MS, emitAdminManualAuditEvent } from '@/modules/admin/admin-manual-audit-event'

describe('admin manual audit event', () => {
  test('does nothing when no audit hook is configured', async () => {
    await expect(
      emitAdminManualAuditEvent(
        {},
        {
          action: 'admin_manual_completion_reconcile',
          result: 'succeeded',
          targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
        },
      ),
    ).resolves.toBeUndefined()
  })

  test('emits audit event when hook succeeds', async () => {
    const onAuditEvent = vi.fn()

    await emitAdminManualAuditEvent(
      { onAuditEvent },
      {
        action: 'admin_manual_health_refresh',
        result: 'failed',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000002',
        errorCode: 'supplier_connector_operation_failed',
      },
    )

    expect(onAuditEvent).toHaveBeenCalledWith({
      action: 'admin_manual_health_refresh',
      result: 'failed',
      targetSupplierAccountId: '40000000-0000-0000-0000-000000000002',
      errorCode: 'supplier_connector_operation_failed',
    })
  })

  test('emits sanitized audit failure when audit hook throws', async () => {
    const onAuditEvent = vi.fn().mockRejectedValue(new Error('raw audit sink failure with bearer-token-secret'))
    const onAuditFailure = vi.fn()

    await emitAdminManualAuditEvent(
      { onAuditEvent, onAuditFailure },
      {
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        targetConnectorSessionId: '40000000-0000-0000-0000-000000000003',
        errorCode: 'rate_limited',
      },
    )

    expect(onAuditFailure).toHaveBeenCalledWith({
      action: 'admin_manual_completion_reconcile',
      failure: 'audit_hook_failed',
      attemptedResult: 'rate_limited',
      targetConnectorSessionId: '40000000-0000-0000-0000-000000000003',
      errorCode: 'rate_limited',
    })
    expect(JSON.stringify(onAuditFailure.mock.calls)).not.toContain('bearer-token-secret')
  })

  test('omits empty optional metadata in audit failure payload', async () => {
    const onAuditEvent = vi.fn().mockRejectedValue(new Error('audit sink failed'))
    const onAuditFailure = vi.fn()

    await emitAdminManualAuditEvent(
      { onAuditEvent, onAuditFailure },
      {
        action: 'admin_manual_completion_reconcile',
        result: 'failed',
        targetConnectorSessionId: '',
        targetSupplierAccountId: '',
        errorCode: '',
      },
    )

    expect(onAuditFailure).toHaveBeenCalledWith({
      action: 'admin_manual_completion_reconcile',
      failure: 'audit_hook_failed',
      attemptedResult: 'failed',
    })
  })

  test('emits sanitized fallback telemetry when audit failure hook errors', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const onAuditEvent = vi.fn().mockRejectedValue(new Error('audit sink failed with raw-admin-token'))
    const onAuditFailure = vi.fn().mockRejectedValue(new Error('failure hook failed with raw-admin-token'))

    await expect(
      emitAdminManualAuditEvent(
        { onAuditEvent, onAuditFailure },
        {
          action: 'admin_manual_health_refresh',
          result: 'invalid_request',
          errorCode: 'invalid_request',
        },
      ),
    ).resolves.toBeUndefined()

    expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('admin_manual_audit_failure_hook_failed'))
    expect(stderrWrite).toHaveBeenCalledWith(expect.stringContaining('admin_manual_health_refresh'))
    expect(JSON.stringify(stderrWrite.mock.calls)).not.toContain('raw-admin-token')

    stderrWrite.mockRestore()
  })

  test('times out blocked audit hooks and emits sanitized audit failure', async () => {
    vi.useFakeTimers()

    try {
      const onAuditEvent = vi.fn().mockImplementation(() => new Promise(() => undefined))
      const onAuditFailure = vi.fn()
      const emitPromise = emitAdminManualAuditEvent(
        { onAuditEvent, onAuditFailure },
        {
          action: 'admin_manual_completion_reconcile',
          result: 'unauthorized',
          errorCode: 'unauthorized',
        },
      )

      await vi.advanceTimersByTimeAsync(ADMIN_MANUAL_AUDIT_HOOK_TIMEOUT_MS)
      await expect(emitPromise).resolves.toBeUndefined()

      expect(onAuditFailure).toHaveBeenCalledWith({
        action: 'admin_manual_completion_reconcile',
        failure: 'audit_hook_failed',
        attemptedResult: 'unauthorized',
        errorCode: 'unauthorized',
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
