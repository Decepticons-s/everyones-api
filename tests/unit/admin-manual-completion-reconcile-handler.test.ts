import { NextRequest } from 'next/server'
import { describe, expect, test, vi } from 'vitest'

import { createAdminManualCompletionReconcileHandler } from '@/modules/admin/admin-manual-completion-reconcile-handler'
import type { SupplierAccountView } from '@/modules/suppliers/supplier-service'

const MAX_REQUEST_BODY_BYTES = 65_536
const OVERSIZED_BODY_BYTES = MAX_REQUEST_BODY_BYTES + 1

interface CreateRequestOptions {
  contentLength?: string
}

function getByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

function createOversizedValidJsonBody(): string {
  const payload = JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
  const paddingBytes = Math.max(1, OVERSIZED_BODY_BYTES - getByteLength(payload))

  return `${' '.repeat(paddingBytes)}${payload}`
}

function createRequest(body: string, authorizationHeader?: string, options?: Readonly<CreateRequestOptions>): NextRequest {
  const headers = new Headers({ 'content-type': 'application/json' })

  if (authorizationHeader) {
    headers.set('authorization', authorizationHeader)
  }

  if (options?.contentLength) {
    headers.set('content-length', options.contentLength)
  }

  return new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
    method: 'POST',
    headers,
    body,
  })
}

function createAccountView(): SupplierAccountView {
  return Object.freeze({
    id: 'supplier-account-1',
    supplierUserId: 'supplier-user-1',
    provider: 'openai',
    planTier: null,
    accountLabel: 'OpenAI Account',
    connectorType: 'cliproxy_sidecar',
    status: 'connected',
    healthState: 'unknown',
    lastHealthCheckAt: null,
    lastTokenRefreshAt: null,
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: null,
    createdAt: '2026-04-26T00:00:00.000Z',
    updatedAt: '2026-04-26T00:00:00.000Z',
    disabledAt: null,
  })
}

describe('admin manual completion reconcile handler', () => {
  test('returns unauthorized and does not call supplier service when authorization is missing', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const audit = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        result: 'unauthorized',
      }),
    )
  })

  test('returns invalid_request and does not call supplier service when body is malformed JSON', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest('{', 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when declared content-length is oversized', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(
      createRequest('{"connectorSessionId":"40000000-0000-0000-0000-000000000001"}', 'Bearer expected-token', {
        contentLength: String(OVERSIZED_BODY_BYTES),
      }),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when declared and actual content-length mismatch', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const bodyPayload = '{"connectorSessionId":"40000000-0000-0000-0000-000000000001"}'
    const response = await handler(
      createRequest(bodyPayload, 'Bearer expected-token', {
        contentLength: String(getByteLength(bodyPayload) - 1),
      }),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when actual body is oversized without content-length', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(createOversizedValidJsonBody(), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when body has unknown keys', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' }), 'Bearer expected-token'),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when connectorSessionId is missing', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({}), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when connectorSessionId has invalid type', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: 42 }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when connectorSessionId is not a UUID', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: 'not-a-uuid' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns rate_limited with status 429 and does not call service when rate limiter denies request', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn()
    const shouldAllowManualReconcileRequest = vi.fn().mockResolvedValue(false)
    const audit = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      shouldAllowManualReconcileRequest,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(shouldAllowManualReconcileRequest).toHaveBeenCalledWith({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
    expect(reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
      }),
    )
  })

  test('returns success envelope with safe account view on successful reconcile', async () => {
    const account = createAccountView()
    const reconcileConnectionCompletionBySessionId = vi.fn().mockResolvedValue({ account })
    const audit = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { account }, error: null })
    expect(reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(1)
    expect(reconcileConnectionCompletionBySessionId).toHaveBeenCalledWith({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        result: 'succeeded',
        targetConnectorSessionId: '40000000-0000-0000-0000-000000000001',
      }),
    )
    const serialized = JSON.stringify(body)

    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('completionReservationToken')
  })

  test('redacts extra sensitive fields if service returns them unexpectedly', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockResolvedValue({
      account: {
        ...createAccountView(),
        connectorAccountRef: 'sensitive-account-ref',
        encryptedCredentialRef: 'sensitive-credential-ref',
        connectorSessionRef: 'sensitive-session-ref',
        reservationToken: 'sensitive-reservation-token',
        sidecarBody: 'sensitive-sidecar-body',
        bearerToken: 'sensitive-bearer-token',
        stack: 'sensitive-stack',
      },
      token: 'sensitive-token',
    })
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: 'supplier-account-1',
        },
      },
      error: null,
    })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('reservationToken')
    expect(serialized).not.toContain('sidecarBody')
    expect(serialized).not.toContain('bearerToken')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('sensitive-account-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('sensitive-session-ref')
    expect(serialized).not.toContain('sensitive-reservation-token')
    expect(serialized).not.toContain('sensitive-sidecar-body')
    expect(serialized).not.toContain('sensitive-bearer-token')
    expect(serialized).not.toContain('sensitive-stack')
  })

  test('maps nested connector session not found errors from cause and aggregate trees to safe response code without leaking internals', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockRejectedValue(
      new Error('upstream sidecar body with bearer=synthetic-completion-token', {
        cause: new AggregateError([
          new Error('connectorAccountRef=sensitive-account-ref'),
          new Error('supplier_connector_session_not_found'),
          new Error('encryptedCredentialRef=sensitive-credential-ref'),
        ]),
      }),
    )
    const audit = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_session_not_found' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        result: 'failed',
        errorCode: 'supplier_connector_session_not_found',
      }),
    )

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('synthetic-completion-token')
    expect(serialized).not.toContain('sensitive-account-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
  })

  test('maps supplier service not found error to safe response code', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockRejectedValue(new Error('supplier_connector_session_not_found'))
    const audit = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_session_not_found' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        result: 'failed',
        errorCode: 'supplier_connector_session_not_found',
      }),
    )
  })

  test('maps supplier service status transition error to safe response code', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockRejectedValue(new Error('invalid_supplier_status_transition'))
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_supplier_status_transition' })
  })

  test('emits sanitized audit failure signal when audit hook throws and does not break response handling', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockResolvedValue({ account: createAccountView() })
    const onAuditEvent = vi.fn().mockRejectedValue(new Error('audit writer exploded with sensitive sidecar body'))
    const onAuditFailure = vi.fn()
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
      onAuditEvent,
      onAuditFailure,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: 'supplier-account-1',
        },
      },
      error: null,
    })
    expect(onAuditFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_completion_reconcile',
        failure: 'audit_hook_failed',
        attemptedResult: 'succeeded',
      }),
    )

    const serializedSignal = JSON.stringify(onAuditFailure.mock.calls[0]?.[0])
    expect(serializedSignal).not.toContain('audit writer exploded with sensitive sidecar body')
    expect(serializedSignal).not.toContain('stack')
    expect(serializedSignal).not.toContain('cause')
    expect(serializedSignal).not.toContain('connectorAccountRef')
    expect(serializedSignal).not.toContain('encryptedCredentialRef')
  })

  test('maps nested supplier cleanup operation failures to generic 502 envelope without leaking internals', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockRejectedValue(
      new Error('top-level sidecar payload with token=synthetic-completion-cleanup-token', {
        cause: new AggregateError([
          new Error('connectorAccountRef=sensitive-account-ref'),
          new Error('supplier_cleanup_operation_failed', {
            cause: new AggregateError([
              new Error('encryptedCredentialRef=sensitive-credential-ref'),
              new Error('nested cleanup stage failed with bearer=synthetic-completion-nested-token'),
            ]),
          }),
        ]),
      }),
    )
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_operation_failed' })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('supplier_cleanup_operation_failed')
    expect(serialized).not.toContain('synthetic-completion-cleanup-token')
    expect(serialized).not.toContain('synthetic-completion-nested-token')
    expect(serialized).not.toContain('sensitive-account-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('sidecar')
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('ref')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('cause')
  })

  test('redacts unexpected supplier service errors to supplier_connector_operation_failed', async () => {
    const reconcileConnectionCompletionBySessionId = vi.fn().mockRejectedValue(new Error('raw sidecar bearer token leaked'))
    const handler = createAdminManualCompletionReconcileHandler({
      adminTriggerToken: 'expected-token',
      reconcileConnectionCompletionBySessionId,
    })

    const response = await handler(createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_operation_failed' })
    const serialized = JSON.stringify(body)

    expect(serialized).not.toContain('raw sidecar bearer token leaked')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('cause')
  })
})
