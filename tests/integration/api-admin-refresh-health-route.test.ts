import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import {
  assertEntriesDoNotContainExactValues,
  assertEntriesDoNotContainSubstrings,
  collectAuditEntriesByEventAndResult,
  isCanonicalUuidLikeString,
} from './helpers/audit-log-test-helpers'
import {
  assertSingleSanitizedSuccessAuditEntry,
  assertStderrHasNoSuccessLeaks,
  assertSuccessResponseEnvelopeAndRedaction,
  EXPECTED_INVALID_REQUEST_AUDIT_EVENT,
  EXPECTED_RATE_LIMITED_AUDIT_EVENT,
  EXPECTED_SERVICE_FAILURE_AUDIT_EVENT,
  EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
  FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES,
  FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS,
  FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS,
  FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES,
  FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS,
  FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS,
  isExpectedUnauthorizedRouteAuditEntry,
  isInvalidRequestRouteAuditEntry,
  isRateLimitedRouteAuditEntry,
  isServiceFailureRouteAuditEntry,
  isUnauthorizedRouteAuditEntry,
  stringifyCapturedOutput,
  SUCCESS_REFRESH_HEALTH_SERVICE_RESULT,
} from './helpers/admin-refresh-health-route-test-helpers'

const MAX_REQUEST_BODY_BYTES = 65_536
const OVERSIZED_BODY_BYTES = MAX_REQUEST_BODY_BYTES + 1
const VALID_SUPPLIER_ACCOUNT_ID = '40000000-0000-0000-0000-000000000001'
const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000001'
const SESSION_SECRET = 'a'.repeat(32)

function createAdminSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=${createSessionCookieValue(['admin'], SESSION_SECRET, ADMIN_USER_ID)}`
}

function createBuyerSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=${createSessionCookieValue(['buyer'], SESSION_SECRET, ADMIN_USER_ID)}`
}

const getByteLength = (value: string): number => {
  return new TextEncoder().encode(value).length
}

const createOversizedValidJsonBody = (): string => {
  const payload = JSON.stringify({ supplierAccountId: VALID_SUPPLIER_ACCOUNT_ID })
  const paddingBytes = Math.max(1, OVERSIZED_BODY_BYTES - getByteLength(payload))

  return `${' '.repeat(paddingBytes)}${payload}`
}

const assertSanitizedInvalidRequestAudit = (stdoutOutput: string): void => {
  const invalidRequestRouteAuditEntries = collectAuditEntriesByEventAndResult(
    stdoutOutput,
    EXPECTED_INVALID_REQUEST_AUDIT_EVENT,
    'invalid_request',
  )
  expect(invalidRequestRouteAuditEntries.length).toBeGreaterThan(0)

  const safeInvalidRequestRouteAuditEntries = invalidRequestRouteAuditEntries.filter(isInvalidRequestRouteAuditEntry)
  expect(safeInvalidRequestRouteAuditEntries).toHaveLength(invalidRequestRouteAuditEntries.length)
  assertEntriesDoNotContainSubstrings(safeInvalidRequestRouteAuditEntries, FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS)
  assertEntriesDoNotContainExactValues(safeInvalidRequestRouteAuditEntries, FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES)

  for (const invalidRequestRouteAuditEntry of safeInvalidRequestRouteAuditEntries) {
    expect(invalidRequestRouteAuditEntry.level).toBe('warn')
    expect(typeof invalidRequestRouteAuditEntry.timestamp).toBe('string')
    expect(invalidRequestRouteAuditEntry.metadata.result).toBe('invalid_request')
    expect(invalidRequestRouteAuditEntry.metadata.errorCode).toBe('invalid_request')

    if ('targetSupplierAccountId' in invalidRequestRouteAuditEntry.metadata) {
      expect(isCanonicalUuidLikeString(invalidRequestRouteAuditEntry.metadata.targetSupplierAccountId)).toBe(true)
    }
  }
}

const mocks = vi.hoisted(() => ({
  refreshHealthByAccountId: vi.fn(),
  createDatabasePool: vi.fn(),
  withDatabaseClient: vi.fn(),
  createUnavailableSupplierConnector: vi.fn(),
  createCLIProxySidecarConnector: vi.fn(),
  loadConfig: vi.fn(),
}))

vi.mock('@/config/env', () => ({
  loadConfig: mocks.loadConfig,
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: mocks.createDatabasePool,
  withDatabaseClient: mocks.withDatabaseClient,
}))

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: vi.fn(() => Object.freeze({})),
}))

vi.mock('@/modules/suppliers/supplier-service', () => ({
  createSupplierService: vi.fn(() =>
    Object.freeze({
      refreshHealthByAccountId: mocks.refreshHealthByAccountId,
    }),
  ),
}))

vi.mock('@/modules/connector/unavailable-supplier-connector', () => ({
  createUnavailableSupplierConnector: mocks.createUnavailableSupplierConnector,
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: mocks.createCLIProxySidecarConnector,
}))

import { POST, resetAdminManualHealthRefreshRateLimitStateForTests } from '../../app/api/admin/supplier-accounts/refresh-health/route'

describe('admin refresh health API route', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', SESSION_SECRET)

    mocks.refreshHealthByAccountId.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createUnavailableSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()
    mocks.loadConfig.mockReset()

    mocks.loadConfig.mockReturnValue({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: SESSION_SECRET,
      nodeEnv: 'test',
      cliproxySidecar: null,
    })

    mocks.createDatabasePool.mockReturnValue({
      end: vi.fn(async () => undefined),
    })

    mocks.createUnavailableSupplierConnector.mockReturnValue(Object.freeze({}))
    mocks.createCLIProxySidecarConnector.mockReturnValue(Object.freeze({}))

    mocks.withDatabaseClient.mockImplementation(async (pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      void pool
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    resetAdminManualHealthRefreshRateLimitStateForTests()
  })

  test('returns unauthorized for missing authorization, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const unauthorizedRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
        'unauthorized',
      )

      expect(unauthorizedRouteAuditEntries.length).toBeGreaterThan(0)
      const safeUnauthorizedRouteAuditEntries = unauthorizedRouteAuditEntries.filter(isUnauthorizedRouteAuditEntry)
      expect(safeUnauthorizedRouteAuditEntries).toHaveLength(unauthorizedRouteAuditEntries.length)
      expect(safeUnauthorizedRouteAuditEntries.some(isExpectedUnauthorizedRouteAuditEntry)).toBe(true)
      assertEntriesDoNotContainSubstrings(safeUnauthorizedRouteAuditEntries, FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns unauthorized for a non-admin session, emits sanitized audit, and does not allocate resources', async () => {

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createBuyerSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(403)
      expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const unauthorizedRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
        'unauthorized',
      )

      expect(unauthorizedRouteAuditEntries.length).toBeGreaterThan(0)
      const safeUnauthorizedRouteAuditEntries = unauthorizedRouteAuditEntries.filter(isUnauthorizedRouteAuditEntry)
      expect(safeUnauthorizedRouteAuditEntries).toHaveLength(unauthorizedRouteAuditEntries.length)
      expect(safeUnauthorizedRouteAuditEntries.some(isExpectedUnauthorizedRouteAuditEntry)).toBe(true)
      assertEntriesDoNotContainSubstrings(safeUnauthorizedRouteAuditEntries, FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for malformed JSON and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: '{',
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for oversized declared content-length, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
        'content-length': String(OVERSIZED_BODY_BYTES),
      },
      body: JSON.stringify({ supplierAccountId: VALID_SUPPLIER_ACCOUNT_ID }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSanitizedInvalidRequestAudit(stdoutOutput)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for declared and actual content-length mismatch, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const bodyPayload = JSON.stringify({ supplierAccountId: VALID_SUPPLIER_ACCOUNT_ID })
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
        'content-length': String(getByteLength(bodyPayload) - 1),
      },
      body: bodyPayload,
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSanitizedInvalidRequestAudit(stdoutOutput)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for oversized body without content-length, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: createOversizedValidJsonBody(),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSanitizedInvalidRequestAudit(stdoutOutput)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for unknown body keys, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplierAccountId: '40000000-0000-0000-0000-000000000001',
        extra: 'not-allowed',
        connectorAccountRef: 'sensitive-ref',
        credential: 'sensitive-credential',
        token: 'expected-token',
      }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSanitizedInvalidRequestAudit(stdoutOutput)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for invalid supplierAccountId and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: 'not-a-uuid' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
  })

  test('returns rate_limited after exceeding allowed requests for the same supplierAccountId', async () => {
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()

    mocks.refreshHealthByAccountId.mockResolvedValue({
      account: {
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
      },
    })

    const buildRequest = () =>
      new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
        method: 'POST',
        headers: {
          cookie: createAdminSessionCookieHeader(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
      })

    const firstResponse = await POST(buildRequest())
    expect(firstResponse.status).toBe(200)

    const secondResponse = await POST(buildRequest())
    expect(secondResponse.status).toBe(200)

    const thirdResponse = await POST(buildRequest())
    expect(thirdResponse.status).toBe(200)

    expect(mocks.createDatabasePool).toHaveBeenCalledTimes(3)
    expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(3)

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()
    mocks.createUnavailableSupplierConnector.mockClear()
    mocks.createCLIProxySidecarConnector.mockClear()
    mocks.refreshHealthByAccountId.mockClear()

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    try {
      const fourthResponse = await POST(buildRequest())
      const fourthBody = await fourthResponse.json()

      expect(fourthResponse.status).toBe(429)
      expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const rateLimitedRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_RATE_LIMITED_AUDIT_EVENT,
        'rate_limited',
      )
      expect(rateLimitedRouteAuditEntries.length).toBeGreaterThan(0)

      const safeRateLimitedRouteAuditEntries = rateLimitedRouteAuditEntries.filter(isRateLimitedRouteAuditEntry)
      expect(safeRateLimitedRouteAuditEntries).toHaveLength(rateLimitedRouteAuditEntries.length)
      assertEntriesDoNotContainSubstrings(safeRateLimitedRouteAuditEntries, FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns conflict envelope for invalid_supplier_status_transition and emits sanitized failure audit schema', async () => {
    mocks.refreshHealthByAccountId.mockRejectedValue(new Error('invalid_supplier_status_transition'))

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValueOnce({ end: poolEnd })

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(409)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_supplier_status_transition' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const serviceFailureRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_SERVICE_FAILURE_AUDIT_EVENT,
        'failed',
      )

      expect(serviceFailureRouteAuditEntries.length).toBeGreaterThan(0)
      assertEntriesDoNotContainSubstrings(serviceFailureRouteAuditEntries, FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS)
      assertEntriesDoNotContainExactValues(serviceFailureRouteAuditEntries, FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES)
      expect(
        serviceFailureRouteAuditEntries.some((entry) => {
          if (!entry || typeof entry !== 'object') {
            return false
          }

          const metadata = (entry as { metadata?: unknown }).metadata

          if (!metadata || typeof metadata !== 'object') {
            return false
          }

          return (metadata as { errorCode?: unknown }).errorCode === 'invalid_supplier_status_transition'
        }),
      ).toBe(true)

      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledTimes(1)
      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
      expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
      expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(1)
      expect(mocks.createUnavailableSupplierConnector).toHaveBeenCalledTimes(1)
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns safe failure envelope for unexpected refresh service errors and emits sanitized failure audit schema', async () => {
    mocks.refreshHealthByAccountId.mockRejectedValue({
      message: [
        'sensitive-auth-bait',
        'sensitive-bearer-token-bait',
        'sensitive-api-key-bait',
        'sensitive-secret-bait',
        'sensitive-password-bait',
        'sensitive-session-token-bait',
        'sensitive-set-cookie-bait',
        'sensitive-connector-ref-bait',
        'sensitive-connector-account-ref-bait',
        'sensitive-credential-bait',
        'sensitive-stack-bait',
        'sensitive-cause-bait',
        'sensitive-request-body-bait',
      ].join(' '),
      stack: 'sensitive-stack-bait',
      cause: {
        token: 'sensitive-bearer-token-bait',
        headers: {
          cookie: createAdminSessionCookieHeader(),
          'set-cookie': 'sensitive-set-cookie-bait',
        },
      },
      requestBody: {
        apiKey: 'sensitive-api-key-bait',
        secret: 'sensitive-secret-bait',
        password: 'sensitive-password-bait',
        connectorRef: 'sensitive-connector-ref-bait',
        connectorAccountRef: 'sensitive-connector-account-ref-bait',
        credential: 'sensitive-credential-bait',
      },
      sessionToken: 'sensitive-session-token-bait',
    })

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValueOnce({ end: poolEnd })

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(502)
      expect(body).toEqual({ success: false, data: null, error: 'supplier_connector_operation_failed' })
      const serializedBody = JSON.stringify(body)
      expect(serializedBody).not.toContain('sensitive-auth-bait')
      expect(serializedBody).not.toContain('sensitive-bearer-token-bait')
      expect(serializedBody).not.toContain('sensitive-api-key-bait')
      expect(serializedBody).not.toContain('sensitive-secret-bait')
      expect(serializedBody).not.toContain('sensitive-password-bait')
      expect(serializedBody).not.toContain('sensitive-session-token-bait')
      expect(serializedBody).not.toContain('sensitive-set-cookie-bait')
      expect(serializedBody).not.toContain('sensitive-connector-ref-bait')
      expect(serializedBody).not.toContain('sensitive-connector-account-ref-bait')
      expect(serializedBody).not.toContain('sensitive-credential-bait')
      expect(serializedBody).not.toContain('sensitive-stack-bait')
      expect(serializedBody).not.toContain('sensitive-cause-bait')
      expect(serializedBody).not.toContain('sensitive-request-body-bait')
      expect(serializedBody).not.toContain('expected-token')

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const serviceFailureRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_SERVICE_FAILURE_AUDIT_EVENT,
        'failed',
      )

      expect(serviceFailureRouteAuditEntries.length).toBeGreaterThan(0)

      const safeServiceFailureRouteAuditEntries = serviceFailureRouteAuditEntries.filter(isServiceFailureRouteAuditEntry)
      expect(safeServiceFailureRouteAuditEntries).toHaveLength(serviceFailureRouteAuditEntries.length)
      assertEntriesDoNotContainSubstrings(safeServiceFailureRouteAuditEntries, FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS)
      assertEntriesDoNotContainExactValues(safeServiceFailureRouteAuditEntries, FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES)

      for (const exactValue of FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES) {
        expect(stdoutOutput).not.toContain(exactValue)
      }

      const lowerCasedStdoutOutput = stdoutOutput.toLowerCase()
      for (const forbiddenSubstring of FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS) {
        expect(lowerCasedStdoutOutput).not.toContain(forbiddenSubstring)
      }

      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledTimes(1)
      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
      expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
      expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(1)
      expect(mocks.createUnavailableSupplierConnector).toHaveBeenCalledTimes(1)
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('forwards exact CLIProxy sidecar config (including bearerToken) and preserves safe success behavior', async () => {
    const syntheticSidecarBearerToken = 'synthetic-sidecar-bearer-token'
    const firstAuthorizationUrlAllowlistEntry = Object.freeze({
      url: 'https://auth.openai.com/oauth/token',
    })
    const secondAuthorizationUrlAllowlistEntry = Object.freeze({
      url: 'https://login.example.com/oauth/token',
    })
    const authorizationUrlAllowlist = Object.freeze([
      firstAuthorizationUrlAllowlistEntry,
      secondAuthorizationUrlAllowlistEntry,
    ])
    const cliproxySidecarConfig = Object.freeze({
      baseUrl: 'http://127.0.0.1:9000',
      timeoutMs: 5_000,
      bearerToken: syntheticSidecarBearerToken,
      authorizationUrlAllowlist,
    })

    mocks.loadConfig.mockReturnValue({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: SESSION_SECRET,
      nodeEnv: 'test',
      cliproxySidecar: cliproxySidecarConfig,
    })
    mocks.refreshHealthByAccountId.mockResolvedValue(SUCCESS_REFRESH_HEALTH_SERVICE_RESULT)

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValue({ end: poolEnd })

    const supplierAccountId = '40000000-0000-0000-0000-000000000001'
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      assertSuccessResponseEnvelopeAndRedaction(body)
      expect(JSON.stringify(body)).not.toContain(syntheticSidecarBearerToken)

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSingleSanitizedSuccessAuditEntry(stdoutOutput, supplierAccountId)
      expect(stdoutOutput).not.toContain(syntheticSidecarBearerToken)

      const stderrOutput = stringifyCapturedOutput(stderrWrite.mock.calls)
      assertStderrHasNoSuccessLeaks(stderrOutput)
      expect(stderrOutput).not.toContain(syntheticSidecarBearerToken)

      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledTimes(1)
      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId })
      expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
      expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(1)
      expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)

      const cliproxySidecarConnectorCallArgs = mocks.createCLIProxySidecarConnector.mock.calls[0]?.[0]
      expect(cliproxySidecarConnectorCallArgs).toEqual({ config: cliproxySidecarConfig })
      expect(cliproxySidecarConnectorCallArgs?.config).toBe(cliproxySidecarConfig)
      expect(cliproxySidecarConnectorCallArgs?.config.bearerToken).toBe(syntheticSidecarBearerToken)
      expect(cliproxySidecarConnectorCallArgs?.config.authorizationUrlAllowlist).toEqual(authorizationUrlAllowlist)
      expect(cliproxySidecarConnectorCallArgs?.config.authorizationUrlAllowlist).toBe(authorizationUrlAllowlist)
      expect(cliproxySidecarConnectorCallArgs?.config.authorizationUrlAllowlist[0]).toEqual(
        firstAuthorizationUrlAllowlistEntry,
      )
      expect(cliproxySidecarConnectorCallArgs?.config.authorizationUrlAllowlist[0]).toBe(
        firstAuthorizationUrlAllowlistEntry,
      )

      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
      stderrWrite.mockRestore()
    }
  })

  test('returns safe success envelope and emits sanitized success audit schema when authorization and payload are valid', async () => {
    mocks.refreshHealthByAccountId.mockResolvedValue(SUCCESS_REFRESH_HEALTH_SERVICE_RESULT)

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValue({ end: poolEnd })

    const supplierAccountId = '40000000-0000-0000-0000-000000000001'
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      assertSuccessResponseEnvelopeAndRedaction(body)

      const stdoutOutput = stringifyCapturedOutput(stdoutWrite.mock.calls)
      assertSingleSanitizedSuccessAuditEntry(stdoutOutput, supplierAccountId)

      const stderrOutput = stringifyCapturedOutput(stderrWrite.mock.calls)
      assertStderrHasNoSuccessLeaks(stderrOutput)

      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledTimes(1)
      expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId })
      expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
      expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(1)
      expect(mocks.createUnavailableSupplierConnector).toHaveBeenCalledTimes(1)
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
      stderrWrite.mockRestore()
    }
  })
})
