import { describe, expect, test } from 'vitest'

import {
  EXPECTED_INVALID_REQUEST_AUDIT_EVENT,
  EXPECTED_RATE_LIMITED_AUDIT_EVENT,
  EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
  assertSuccessResponseEnvelopeAndRedaction,
  isInvalidRequestRouteAuditEntry,
  isRateLimitedRouteAuditEntry,
  isServiceFailureRouteAuditEntry,
  isUnauthorizedRouteAuditEntry,
  stringifyCapturedOutput,
} from './admin-refresh-health-route-test-helpers'

describe('admin-refresh-health-route-test-helpers', () => {
  test('isUnauthorizedRouteAuditEntry accepts exact safe unauthorized entry', () => {
    const entry = {
      level: 'warn',
      event: EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
      metadata: {
        result: 'unauthorized',
        errorCode: 'unauthorized',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    expect(isUnauthorizedRouteAuditEntry(entry)).toBe(true)
  })

  test('isUnauthorizedRouteAuditEntry rejects entries with missing or extra keys', () => {
    const missingMetadataKey = {
      level: 'warn',
      event: EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
      metadata: {
        result: 'unauthorized',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const extraMetadataKey = {
      level: 'warn',
      event: EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
      metadata: {
        result: 'unauthorized',
        errorCode: 'unauthorized',
        extra: 'not-allowed',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const extraRootKey = {
      level: 'warn',
      event: EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
      metadata: {
        result: 'unauthorized',
        errorCode: 'unauthorized',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
      traceId: 'extra',
    }

    expect(isUnauthorizedRouteAuditEntry(missingMetadataKey)).toBe(false)
    expect(isUnauthorizedRouteAuditEntry(extraMetadataKey)).toBe(false)
    expect(isUnauthorizedRouteAuditEntry(extraRootKey)).toBe(false)
  })

  test('isRateLimitedRouteAuditEntry accepts with and without targetSupplierAccountId', () => {
    const withoutTarget = {
      level: 'warn',
      event: EXPECTED_RATE_LIMITED_AUDIT_EVENT,
      metadata: {
        result: 'rate_limited',
        errorCode: 'rate_limited',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const withCanonicalTarget = {
      level: 'warn',
      event: EXPECTED_RATE_LIMITED_AUDIT_EVENT,
      metadata: {
        result: 'rate_limited',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
        errorCode: 'rate_limited',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    expect(isRateLimitedRouteAuditEntry(withoutTarget)).toBe(true)
    expect(isRateLimitedRouteAuditEntry(withCanonicalTarget)).toBe(true)
  })

  test('isRateLimitedRouteAuditEntry rejects non-canonical target and extra metadata keys', () => {
    const nonCanonicalTarget = {
      level: 'warn',
      event: EXPECTED_RATE_LIMITED_AUDIT_EVENT,
      metadata: {
        result: 'rate_limited',
        targetSupplierAccountId: 'not-a-canonical-uuid',
        errorCode: 'rate_limited',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const extraMetadataKey = {
      level: 'warn',
      event: EXPECTED_RATE_LIMITED_AUDIT_EVENT,
      metadata: {
        result: 'rate_limited',
        errorCode: 'rate_limited',
        extra: 'not-allowed',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    expect(isRateLimitedRouteAuditEntry(nonCanonicalTarget)).toBe(false)
    expect(isRateLimitedRouteAuditEntry(extraMetadataKey)).toBe(false)
  })

  test('isInvalidRequestRouteAuditEntry accepts canonical invalid_request target and rejects extra keys', () => {
    const withCanonicalTarget = {
      level: 'warn',
      event: EXPECTED_INVALID_REQUEST_AUDIT_EVENT,
      metadata: {
        result: 'invalid_request',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
        errorCode: 'invalid_request',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const withExtraMetadataKey = {
      level: 'warn',
      event: EXPECTED_INVALID_REQUEST_AUDIT_EVENT,
      metadata: {
        result: 'invalid_request',
        targetSupplierAccountId: '40000000-0000-0000-0000-000000000001',
        errorCode: 'invalid_request',
        reason: 'extra',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    expect(isInvalidRequestRouteAuditEntry(withCanonicalTarget)).toBe(true)
    expect(isInvalidRequestRouteAuditEntry(withExtraMetadataKey)).toBe(false)
  })

  test('isServiceFailureRouteAuditEntry accepts safe shape and rejects wrong result/errorCode/extra keys', () => {
    const safeFailureEntry = {
      level: 'error',
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'failed',
        errorCode: 'supplier_connector_operation_failed',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const wrongResult = {
      level: 'error',
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'rate_limited',
        errorCode: 'supplier_connector_operation_failed',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const wrongErrorCode = {
      level: 'error',
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'failed',
        errorCode: 'invalid_request',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    const extraMetadataKey = {
      level: 'error',
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'failed',
        errorCode: 'supplier_connector_operation_failed',
        details: 'extra',
      },
      timestamp: '2026-04-27T00:00:00.000Z',
    }

    expect(isServiceFailureRouteAuditEntry(safeFailureEntry)).toBe(true)
    expect(isServiceFailureRouteAuditEntry(wrongResult)).toBe(false)
    expect(isServiceFailureRouteAuditEntry(wrongErrorCode)).toBe(false)
    expect(isServiceFailureRouteAuditEntry(extraMetadataKey)).toBe(false)
  })

  test('assertSuccessResponseEnvelopeAndRedaction rejects leaked connector reference fields', () => {
    const safeBody = {
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
          lastTokenRefreshAt: null,
        },
      },
      error: null,
    }

    const leakedBody = {
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
          lastTokenRefreshAt: null,
        },
        connectorAccountRef: 'should-never-leak',
      },
      error: null,
    }

    expect(() => {
      assertSuccessResponseEnvelopeAndRedaction(safeBody)
    }).not.toThrow()

    expect(() => {
      assertSuccessResponseEnvelopeAndRedaction(leakedBody)
    }).toThrow()
  })

  test('assertSuccessResponseEnvelopeAndRedaction rejects unexpected envelope keys', () => {
    const extraRootKeyBody = {
      success: true,
      data: {
        account: {
          id: '40000000-0000-0000-0000-000000000101',
          lastTokenRefreshAt: null,
        },
      },
      error: null,
      meta: {
        traceId: 'not-allowed',
      },
    }

    expect(() => {
      assertSuccessResponseEnvelopeAndRedaction(extraRootKeyBody)
    }).toThrow()
  })

  test('stringifyCapturedOutput joins captured write calls in order', () => {
    const calls: ReadonlyArray<ReadonlyArray<unknown>> = [
      ['first', ' line'],
      [' + ', 2],
      [' + ', true],
      [' + ', null],
    ]

    const output = stringifyCapturedOutput(calls)

    expect(output).toBe('first line + 2 + true + null')
  })
})
