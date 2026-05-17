import { NextRequest } from 'next/server'
import { describe, expect, test, vi } from 'vitest'

import { createAdminManualHealthRefreshHandler } from '@/modules/admin/admin-manual-health-refresh-handler'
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
  const payload = JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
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

  return new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
    method: 'POST',
    headers,
    body,
  })
}

function createAccountView(): SupplierAccountView {
  return Object.freeze({
    id: '40000000-0000-0000-0000-000000000101',
    supplierUserId: '50000000-0000-0000-0000-000000000201',
    provider: 'openai',
    planTier: null,
    accountLabel: 'OpenAI Account',
    connectorType: 'cliproxy_sidecar',
    status: 'active',
    healthState: 'healthy',
    lastHealthCheckAt: '2026-04-26T00:00:00.000Z',
    lastTokenRefreshAt: null,
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: null,
    createdAt: '2026-04-26T00:00:00.000Z',
    updatedAt: '2026-04-26T00:00:00.000Z',
    disabledAt: null,
  })
}

describe('admin manual health refresh handler', () => {
  test('returns unauthorized and does not call supplier service when authorization is missing', async () => {
    const refreshHealthByAccountId = vi.fn()
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'unauthorized',
      }),
    )
  })

  test('does not invoke rate limiter when authorization is missing', async () => {
    const refreshHealthByAccountId = vi.fn()
    const shouldAllowManualHealthRefreshRequest = vi.fn().mockResolvedValue(true)
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      shouldAllowManualHealthRefreshRequest,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(shouldAllowManualHealthRefreshRequest).not.toHaveBeenCalled()
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when body is malformed JSON', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest('{', 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when declared content-length is oversized', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(
      createRequest('{"supplierAccountId":"40000000-0000-0000-0000-000000000001"}', 'Bearer expected-token', {
        contentLength: String(OVERSIZED_BODY_BYTES),
      }),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when declared and actual content-length mismatch', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const bodyPayload = '{"supplierAccountId":"40000000-0000-0000-0000-000000000001"}'
    const response = await handler(
      createRequest(bodyPayload, 'Bearer expected-token', {
        contentLength: String(getByteLength(bodyPayload) - 1),
      }),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when actual body is oversized without content-length', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(createOversizedValidJsonBody(), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when body has unknown keys', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(
      createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' }), 'Bearer expected-token'),
    )
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when supplierAccountId is missing', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({}), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when supplierAccountId has invalid type', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: 42 }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request and does not call supplier service when supplierAccountId is not a UUID', async () => {
    const refreshHealthByAccountId = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: 'not-a-uuid' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns rate_limited with status 429 and does not call service when rate limiter denies request', async () => {
    const refreshHealthByAccountId = vi.fn()
    const shouldAllowManualHealthRefreshRequest = vi.fn().mockResolvedValue(false)
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      shouldAllowManualHealthRefreshRequest,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(shouldAllowManualHealthRefreshRequest).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'rate_limited',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
      }),
    )
  })

  test('fails closed with sanitized rate_limited response when rate limiter throws', async () => {
    const refreshHealthByAccountId = vi.fn()
    const sensitiveBait = 'bearer=super-secret api_key=abc123 token=xyz secret=hidden'
    const shouldAllowManualHealthRefreshRequest = vi.fn().mockRejectedValue(new Error(sensitiveBait))
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      shouldAllowManualHealthRefreshRequest,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(429)
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(refreshHealthByAccountId).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'rate_limited',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
        errorCode: 'rate_limited',
      }),
    )

    const serializedBody = JSON.stringify(body)
    const serializedAuditCall = JSON.stringify(audit.mock.calls[0]?.[0])
    expect(serializedBody).not.toContain('bearer')
    expect(serializedBody).not.toContain('api_key')
    expect(serializedBody).not.toContain('token')
    expect(serializedBody).not.toContain('secret')
    expect(serializedBody).not.toContain(sensitiveBait)
    expect(serializedAuditCall).not.toContain('bearer')
    expect(serializedAuditCall).not.toContain('api_key')
    expect(serializedAuditCall).not.toContain('token')
    expect(serializedAuditCall).not.toContain('secret')
    expect(serializedAuditCall).not.toContain(sensitiveBait)
  })

  test('returns success envelope with safe account view on successful refresh', async () => {
    const account = createAccountView()
    const refreshHealthByAccountId = vi.fn().mockResolvedValue({ account })
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, data: { account }, error: null })
    expect(refreshHealthByAccountId).toHaveBeenCalledTimes(1)
    expect(refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'succeeded',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
      }),
    )

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('completionReservationToken')
  })

  test('redacts extra sensitive fields if service returns them unexpectedly', async () => {
    const refreshHealthByAccountId = vi.fn().mockResolvedValue({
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
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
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

  test('maps nested supplier account not found errors from cause and aggregate trees to safe response code without leaking internals', async () => {
    const refreshHealthByAccountId = vi.fn().mockRejectedValue(
      new Error('upstream sidecar payload with token=synthetic-health-token', {
        cause: new AggregateError([
          new Error('connectorSessionRef=sensitive-session-ref'),
          new Error('supplier_account_not_found'),
          new Error('encryptedCredentialRef=sensitive-credential-ref'),
        ]),
      }),
    )
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_account_not_found' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'failed',
        errorCode: 'supplier_account_not_found',
      }),
    )

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('synthetic-health-token')
    expect(serialized).not.toContain('sensitive-session-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
  })

  test('maps supplier account not found error to safe response code', async () => {
    const refreshHealthByAccountId = vi.fn().mockRejectedValue(new Error('supplier_account_not_found'))
    const audit = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      onAuditEvent: audit,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_account_not_found' })
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
        result: 'failed',
        errorCode: 'supplier_account_not_found',
      }),
    )
  })

  test('maps supplier service status transition error to safe response code', async () => {
    const refreshHealthByAccountId = vi.fn().mockRejectedValue(new Error('invalid_supplier_status_transition'))
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_supplier_status_transition' })
  })

  test('emits sanitized audit failure signal when audit hook throws and does not break response handling', async () => {
    const refreshHealthByAccountId = vi.fn().mockResolvedValue({ account: createAccountView() })
    const onAuditEvent = vi.fn().mockRejectedValue(new Error('audit writer exploded with sensitive sidecar body'))
    const onAuditFailure = vi.fn()
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
      onAuditEvent,
      onAuditFailure,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
        },
      },
      error: null,
    })
    expect(onAuditFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'admin_manual_health_refresh',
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
    const refreshHealthByAccountId = vi.fn().mockRejectedValue(
      new Error('top-level sidecar payload with token=synthetic-health-cleanup-token', {
        cause: new AggregateError([
          new Error('connectorSessionRef=sensitive-session-ref'),
          new Error('supplier_cleanup_operation_failed', {
            cause: new AggregateError([
              new Error('encryptedCredentialRef=sensitive-credential-ref'),
              new Error('nested cleanup stage failed with bearer=synthetic-health-nested-token'),
            ]),
          }),
        ]),
      }),
    )
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_operation_failed' })

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('supplier_cleanup_operation_failed')
    expect(serialized).not.toContain('synthetic-health-cleanup-token')
    expect(serialized).not.toContain('synthetic-health-nested-token')
    expect(serialized).not.toContain('sensitive-session-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('sidecar')
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('ref')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('cause')
  })

  test('redacts unexpected supplier service errors to supplier_connector_operation_failed', async () => {
    const refreshHealthByAccountId = vi.fn().mockRejectedValue(new Error('raw sidecar bearer token leaked'))
    const handler = createAdminManualHealthRefreshHandler({
      adminTriggerToken: 'expected-token',
      refreshHealthByAccountId,
    })

    const response = await handler(createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }), 'Bearer expected-token'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_operation_failed' })
    const serialized = JSON.stringify(body)

    expect(serialized).not.toContain('raw sidecar bearer token leaked')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('cause')
  })
})
