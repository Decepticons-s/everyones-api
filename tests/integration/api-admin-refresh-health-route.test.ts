import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
  assertEntriesDoNotContainExactValues,
  assertEntriesDoNotContainSubstrings,
  collectAuditEntriesByEventAndResult,
  hasExactKeys,
  isCanonicalUuidLikeString,
  isObjectRecord as isAuditObjectRecord,
} from './helpers/audit-log-test-helpers'

const mocks = vi.hoisted(() => ({
  refreshHealthByAccountId: vi.fn(),
  createDatabasePool: vi.fn(),
  withDatabaseClient: vi.fn(),
  createUnavailableSupplierConnector: vi.fn(),
  createCLIProxySidecarConnector: vi.fn(),
}))

vi.mock('@/config/env', () => ({
  loadConfig: vi.fn(() => ({
    databaseUrl: 'postgres://test',
    redisUrl: 'redis://test',
    authSessionSecret: 'a'.repeat(32),
    nodeEnv: 'test',
    cliproxySidecar: null,
  })),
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

const EXPECTED_UNAUTHORIZED_AUDIT_EVENT = 'admin_manual_health_refresh' as const

type UnauthorizedRouteAuditMetadata = Readonly<{
  result: 'unauthorized'
  errorCode: 'unauthorized'
}>

type UnauthorizedRouteAuditEntry = Readonly<{
  level: 'warn'
  event: typeof EXPECTED_UNAUTHORIZED_AUDIT_EVENT
  metadata: UnauthorizedRouteAuditMetadata
  timestamp: string
}>

const EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY = {
  level: 'warn',
  event: EXPECTED_UNAUTHORIZED_AUDIT_EVENT,
  metadata: {
    result: 'unauthorized',
    errorCode: 'unauthorized',
  },
} as const

const FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS = [
  'expected-token',
  'authorization',
  'bearer',
  'token',
  'connectorref',
  'connectoraccountref',
  'credential',
  'stack',
  'cause',
  'requestbody',
  'supplieraccountid',
] as const

const EXPECTED_RATE_LIMITED_AUDIT_EVENT = 'admin_manual_health_refresh' as const

type RateLimitedRouteAuditMetadataWithoutTarget = Readonly<{
  result: 'rate_limited'
  errorCode: 'rate_limited'
}>

type RateLimitedRouteAuditMetadataWithTarget = Readonly<{
  result: 'rate_limited'
  targetSupplierAccountId: string
  errorCode: 'rate_limited'
}>

type RateLimitedRouteAuditMetadata = RateLimitedRouteAuditMetadataWithoutTarget | RateLimitedRouteAuditMetadataWithTarget

type RateLimitedRouteAuditEntry = Readonly<{
  level: 'warn'
  event: typeof EXPECTED_RATE_LIMITED_AUDIT_EVENT
  metadata: RateLimitedRouteAuditMetadata
  timestamp: string
}>

const FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS = [
  'expected-token',
  'authorization',
  'bearer',
  'token',
  'apikey',
  'api-key',
  'api_key',
  'secret',
  'password',
  'sessiontoken',
  'session-token',
  'session_token',
  'set-cookie',
  'setcookie',
  'connectorref',
  'connectoraccountref',
  'credential',
  'stack',
  'cause',
  'requestbody',
] as const

const EXPECTED_INVALID_REQUEST_AUDIT_EVENT = 'admin_manual_health_refresh' as const

type InvalidRequestRouteAuditMetadataWithoutTarget = Readonly<{
  result: 'invalid_request'
  errorCode: 'invalid_request'
}>

type InvalidRequestRouteAuditMetadataWithTarget = Readonly<{
  result: 'invalid_request'
  targetSupplierAccountId: string
  errorCode: 'invalid_request'
}>

type InvalidRequestRouteAuditMetadata =
  | InvalidRequestRouteAuditMetadataWithoutTarget
  | InvalidRequestRouteAuditMetadataWithTarget

type InvalidRequestRouteAuditEntry = Readonly<{
  level: 'warn'
  event: typeof EXPECTED_INVALID_REQUEST_AUDIT_EVENT
  metadata: InvalidRequestRouteAuditMetadata
  timestamp: string
}>

const FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS = [
  'auth',
  'authorization',
  'bearer',
  'token',
  'apikey',
  'api-key',
  'api_key',
  'secret',
  'password',
  'sessiontoken',
  'session-token',
  'session_token',
  'set-cookie',
  'setcookie',
  'connectorref',
  'connectoraccountref',
  'credential',
  'stack',
  'cause',
  'requestbody',
] as const

const FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES = ['sensitive-ref', 'sensitive-credential', 'expected-token'] as const

const EXPECTED_SERVICE_FAILURE_AUDIT_EVENT = 'admin_manual_health_refresh' as const
const EXPECTED_SERVICE_FAILURE_ERROR_CODE = 'supplier_connector_operation_failed' as const

type ServiceFailureRouteAuditMetadata = Readonly<{
  result: 'failed'
  errorCode: typeof EXPECTED_SERVICE_FAILURE_ERROR_CODE
  targetSupplierAccountId?: string
}>

type ServiceFailureRouteAuditEntry = Readonly<{
  level: 'error'
  event: typeof EXPECTED_SERVICE_FAILURE_AUDIT_EVENT
  metadata: ServiceFailureRouteAuditMetadata
  timestamp: string
}>

const FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS = [
  'auth',
  'authorization',
  'bearer',
  'token',
  'apikey',
  'api-key',
  'api_key',
  'secret',
  'password',
  'sessiontoken',
  'session-token',
  'session_token',
  'set-cookie',
  'setcookie',
  'connectorref',
  'connectoraccountref',
  'credential',
  'stack',
  'cause',
  'requestbody',
] as const

const FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES = [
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
  'expected-token',
] as const

const REQUIRED_ROUTE_AUDIT_ENTRY_KEYS = ['level', 'event', 'metadata', 'timestamp'] as const
const REQUIRED_ERROR_METADATA_KEYS = ['result', 'errorCode'] as const
const REQUIRED_TARGET_SUPPLIER_ACCOUNT_METADATA_KEYS = ['result', 'targetSupplierAccountId', 'errorCode'] as const

const isUnauthorizedRouteAuditEntry = (value: unknown): value is UnauthorizedRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn') {
    return false
  }

  if (value.event !== EXPECTED_UNAUTHORIZED_AUDIT_EVENT) {
    return false
  }

  if (typeof value.timestamp !== 'string') {
    return false
  }

  if (!isAuditObjectRecord(value.metadata) || !hasExactKeys(value.metadata, REQUIRED_ERROR_METADATA_KEYS)) {
    return false
  }

  return value.metadata.result === 'unauthorized' && value.metadata.errorCode === 'unauthorized'
}

const isRateLimitedRouteAuditMetadata = (value: unknown): value is RateLimitedRouteAuditMetadata => {
  if (!isAuditObjectRecord(value)) {
    return false
  }

  const hasWithoutTargetShape =
    hasExactKeys(value, REQUIRED_ERROR_METADATA_KEYS) &&
    value.result === 'rate_limited' &&
    value.errorCode === 'rate_limited'

  if (hasWithoutTargetShape) {
    return true
  }

  const hasWithTargetShape =
    hasExactKeys(value, REQUIRED_TARGET_SUPPLIER_ACCOUNT_METADATA_KEYS) &&
    value.result === 'rate_limited' &&
    isCanonicalUuidLikeString(value.targetSupplierAccountId) &&
    value.errorCode === 'rate_limited'

  return hasWithTargetShape
}

const isRateLimitedRouteAuditEntry = (value: unknown): value is RateLimitedRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn') {
    return false
  }

  if (value.event !== EXPECTED_RATE_LIMITED_AUDIT_EVENT) {
    return false
  }

  if (typeof value.timestamp !== 'string') {
    return false
  }

  return isRateLimitedRouteAuditMetadata(value.metadata)
}

const isInvalidRequestRouteAuditMetadata = (value: unknown): value is InvalidRequestRouteAuditMetadata => {
  if (!isAuditObjectRecord(value)) {
    return false
  }

  const hasWithoutTargetShape =
    hasExactKeys(value, REQUIRED_ERROR_METADATA_KEYS) &&
    value.result === 'invalid_request' &&
    value.errorCode === 'invalid_request'

  if (hasWithoutTargetShape) {
    return true
  }

  const hasWithTargetShape =
    hasExactKeys(value, REQUIRED_TARGET_SUPPLIER_ACCOUNT_METADATA_KEYS) &&
    value.result === 'invalid_request' &&
    isCanonicalUuidLikeString(value.targetSupplierAccountId) &&
    value.errorCode === 'invalid_request'

  return hasWithTargetShape
}

const isInvalidRequestRouteAuditEntry = (value: unknown): value is InvalidRequestRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn' || value.event !== EXPECTED_INVALID_REQUEST_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  return isInvalidRequestRouteAuditMetadata(value.metadata)
}

const isExpectedUnauthorizedRouteAuditEntry = (entry: UnauthorizedRouteAuditEntry): boolean => {
  return (
    entry.level === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.level &&
    entry.event === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.event &&
    entry.metadata.result === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.result &&
    entry.metadata.errorCode === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.errorCode
  )
}

const isServiceFailureRouteAuditEntry = (value: unknown): value is ServiceFailureRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'error' || value.event !== EXPECTED_SERVICE_FAILURE_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  if (!isAuditObjectRecord(value.metadata)) {
    return false
  }

  const hasOnlyErrorMetadataKeys = hasExactKeys(value.metadata, REQUIRED_ERROR_METADATA_KEYS)
  const hasOnlyTargetSupplierAccountMetadataKeys = hasExactKeys(value.metadata, REQUIRED_TARGET_SUPPLIER_ACCOUNT_METADATA_KEYS)

  if (!hasOnlyErrorMetadataKeys && !hasOnlyTargetSupplierAccountMetadataKeys) {
    return false
  }

  const hasKnownResult = value.metadata.result === 'failed'
  const hasKnownErrorCode = value.metadata.errorCode === EXPECTED_SERVICE_FAILURE_ERROR_CODE

  if (!hasKnownResult || !hasKnownErrorCode) {
    return false
  }

  if (hasOnlyTargetSupplierAccountMetadataKeys) {
    return isCanonicalUuidLikeString(value.metadata.targetSupplierAccountId)
  }

  return true
}

describe('admin refresh health API route', () => {
  beforeEach(() => {
    mocks.refreshHealthByAccountId.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createUnavailableSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()

    mocks.createDatabasePool.mockReturnValue({
      end: vi.fn(async () => undefined),
    })

    mocks.createUnavailableSupplierConnector.mockReturnValue(Object.freeze({}))
    mocks.createCLIProxySidecarConnector.mockReturnValue(Object.freeze({}))

    mocks.withDatabaseClient.mockImplementation(async (pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      void pool
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    vi.stubEnv('ADMIN_TRIGGER_TOKEN', 'expected-token')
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

  test('returns unauthorized when ADMIN_TRIGGER_TOKEN is missing, emits sanitized audit, and does not allocate resources', async () => {
    vi.stubEnv('ADMIN_TRIGGER_TOKEN', '')

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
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

  test('returns invalid_request for malformed JSON and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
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

  test('returns invalid_request for unknown body keys, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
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

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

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
        authorization: 'Bearer expected-token',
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
          authorization: 'Bearer expected-token',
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
          authorization: 'Bearer expected-token',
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
        authorization: 'Bearer expected-token',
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

  test('returns safe success envelope when authorization and payload are valid', async () => {
    mocks.refreshHealthByAccountId.mockResolvedValue({
      account: {
        id: '40000000-0000-0000-0000-000000000101',
        supplierUserId: '50000000-0000-0000-0000-000000000201',
        provider: 'openai',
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
      connectorAccountRef: 'should-never-leak',
    })

    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' }),
    })

    const response = await POST(request)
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
    expect(serialized).not.toContain('should-never-leak')

    expect(mocks.refreshHealthByAccountId).toHaveBeenCalledWith({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
  })
})
