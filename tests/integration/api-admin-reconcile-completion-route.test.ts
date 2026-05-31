import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import {
  assertEntriesDoNotContainExactValues,
  assertEntriesDoNotContainSubstrings,
  collectAuditEntriesByEventAndResult,
  hasRequiredKeys,
  isObjectRecord,
  isCanonicalUuidLikeString,
} from './helpers/audit-log-test-helpers'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000001'
const SESSION_SECRET = 'a'.repeat(32)

function createAdminSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=${createSessionCookieValue(['admin'], SESSION_SECRET, ADMIN_USER_ID)}`
}

function createBuyerSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=${createSessionCookieValue(['buyer'], SESSION_SECRET, ADMIN_USER_ID)}`
}

const mocks = vi.hoisted(() => ({
  reconcileConnectionCompletionBySessionId: vi.fn(),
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

import { loadConfig } from '@/config/env'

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
      reconcileConnectionCompletionBySessionId: mocks.reconcileConnectionCompletionBySessionId,
    }),
  ),
}))

vi.mock('@/modules/connector/unavailable-supplier-connector', () => ({
  createUnavailableSupplierConnector: mocks.createUnavailableSupplierConnector,
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: mocks.createCLIProxySidecarConnector,
}))

import { POST, resetAdminManualReconcileRateLimitStateForTests } from '../../app/api/admin/supplier-connector-sessions/reconcile-completion/route'

const EXPECTED_UNAUTHORIZED_AUDIT_EVENT = 'admin_manual_completion_reconcile' as const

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
  'connectorsessionid',
] as const

const EXPECTED_RATE_LIMITED_AUDIT_EVENT = 'admin_manual_completion_reconcile' as const

type RateLimitedRouteAuditMetadataWithoutTarget = Readonly<{
  result: 'rate_limited'
  errorCode: 'rate_limited'
}>

type RateLimitedRouteAuditMetadataWithTarget = Readonly<{
  result: 'rate_limited'
  targetConnectorSessionId: string
  errorCode: 'rate_limited'
}>

type RateLimitedRouteAuditMetadata =
  | RateLimitedRouteAuditMetadataWithoutTarget
  | RateLimitedRouteAuditMetadataWithTarget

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

const EXPECTED_INVALID_REQUEST_AUDIT_EVENT = 'admin_manual_completion_reconcile' as const

type InvalidRequestRouteAuditMetadataWithoutTarget = Readonly<{
  result: 'invalid_request'
  errorCode: 'invalid_request'
}>

type InvalidRequestRouteAuditMetadataWithTarget = Readonly<{
  result: 'invalid_request'
  targetConnectorSessionId: string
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

const MAX_REQUEST_BODY_BYTES = 65_536
const OVERSIZED_BODY_BYTES = MAX_REQUEST_BODY_BYTES + 1
const VALID_CONNECTOR_SESSION_ID = '40000000-0000-0000-0000-000000000001'

const EXPECTED_SERVICE_FAILURE_AUDIT_EVENT = 'admin_manual_completion_reconcile' as const
const EXPECTED_SERVICE_FAILURE_ERROR_CODE = 'supplier_connector_operation_failed' as const
const EXPECTED_SUCCESS_AUDIT_EVENT = 'admin_manual_completion_reconcile' as const

const FORBIDDEN_SUCCESS_AUDIT_SUBSTRINGS = [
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

const FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES = [
  'expected-token',
  'Bearer expected-token',
  'should-never-leak',
] as const

type ServiceFailureRouteAuditMetadata = Readonly<{
  result: 'failed'
  errorCode: typeof EXPECTED_SERVICE_FAILURE_ERROR_CODE
  targetConnectorSessionId?: string
}>

type ServiceFailureRouteAuditEntry = Readonly<{
  level: 'error'
  event: typeof EXPECTED_SERVICE_FAILURE_AUDIT_EVENT
  metadata: ServiceFailureRouteAuditMetadata
  timestamp: string
}>

type SuccessRouteAuditMetadataWithoutErrorCode = Readonly<{
  result: 'succeeded'
  targetConnectorSessionId: string
}>

type SuccessRouteAuditMetadata = SuccessRouteAuditMetadataWithoutErrorCode

type SuccessRouteAuditEntry = Readonly<{
  level: 'info'
  event: typeof EXPECTED_SUCCESS_AUDIT_EVENT
  metadata: SuccessRouteAuditMetadata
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
const REQUIRED_TARGET_CONNECTOR_SESSION_METADATA_KEYS = ['result', 'targetConnectorSessionId', 'errorCode'] as const
const REQUIRED_SUCCESS_METADATA_KEYS = ['result', 'targetConnectorSessionId'] as const

const hasExactKeys = (value: Record<string, unknown>, requiredKeys: readonly string[]): boolean => {
  const valueKeys = Object.keys(value)

  if (valueKeys.length !== requiredKeys.length) {
    return false
  }

  return requiredKeys.every((requiredKey) => Object.prototype.hasOwnProperty.call(value, requiredKey))
}

const assertStdoutOutputIsSanitized = (
  stdoutOutput: string,
  forbiddenSubstrings: readonly string[],
  forbiddenExactValues: readonly string[] = [],
): void => {
  for (const exactValue of forbiddenExactValues) {
    expect(stdoutOutput).not.toContain(exactValue)
  }

  const lowerCasedStdoutOutput = stdoutOutput.toLowerCase()

  for (const forbiddenSubstring of forbiddenSubstrings) {
    expect(lowerCasedStdoutOutput).not.toContain(forbiddenSubstring.toLowerCase())
  }
}

const getByteLength = (value: string): number => {
  return new TextEncoder().encode(value).length
}

const createOversizedValidJsonBody = (): string => {
  const payload = JSON.stringify({ connectorSessionId: VALID_CONNECTOR_SESSION_ID })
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

    if ('targetConnectorSessionId' in invalidRequestRouteAuditEntry.metadata) {
      expect(isCanonicalUuidLikeString(invalidRequestRouteAuditEntry.metadata.targetConnectorSessionId)).toBe(true)
    }
  }
}

const isUnauthorizedRouteAuditEntry = (value: unknown): value is UnauthorizedRouteAuditEntry => {
  if (!isObjectRecord(value) || !hasRequiredKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn' || value.event !== EXPECTED_UNAUTHORIZED_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  if (!isObjectRecord(value.metadata) || !hasRequiredKeys(value.metadata, REQUIRED_ERROR_METADATA_KEYS)) {
    return false
  }

  return value.metadata.result === 'unauthorized' && value.metadata.errorCode === 'unauthorized'
}

const isRateLimitedRouteAuditMetadata = (value: unknown): value is RateLimitedRouteAuditMetadata => {
  if (!isObjectRecord(value)) {
    return false
  }

  const hasWithoutTargetShape =
    hasRequiredKeys(value, REQUIRED_ERROR_METADATA_KEYS) &&
    value.result === 'rate_limited' &&
    value.errorCode === 'rate_limited'

  if (hasWithoutTargetShape) {
    return true
  }

  const hasWithTargetShape =
    hasRequiredKeys(value, REQUIRED_TARGET_CONNECTOR_SESSION_METADATA_KEYS) &&
    value.result === 'rate_limited' &&
    isCanonicalUuidLikeString(value.targetConnectorSessionId) &&
    value.errorCode === 'rate_limited'

  return hasWithTargetShape
}

const isRateLimitedRouteAuditEntry = (value: unknown): value is RateLimitedRouteAuditEntry => {
  if (!isObjectRecord(value) || !hasRequiredKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn' || value.event !== EXPECTED_RATE_LIMITED_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  return isRateLimitedRouteAuditMetadata(value.metadata)
}

const isInvalidRequestRouteAuditMetadata = (value: unknown): value is InvalidRequestRouteAuditMetadata => {
  if (!isObjectRecord(value)) {
    return false
  }

  const hasWithoutTargetShape =
    hasRequiredKeys(value, REQUIRED_ERROR_METADATA_KEYS) &&
    value.result === 'invalid_request' &&
    value.errorCode === 'invalid_request'

  if (hasWithoutTargetShape) {
    return true
  }

  const hasWithTargetShape =
    hasRequiredKeys(value, REQUIRED_TARGET_CONNECTOR_SESSION_METADATA_KEYS) &&
    value.result === 'invalid_request' &&
    isCanonicalUuidLikeString(value.targetConnectorSessionId) &&
    value.errorCode === 'invalid_request'

  return hasWithTargetShape
}

const isInvalidRequestRouteAuditEntry = (value: unknown): value is InvalidRequestRouteAuditEntry => {
  if (!isObjectRecord(value) || !hasRequiredKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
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
  if (!isObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'error' || value.event !== EXPECTED_SERVICE_FAILURE_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  if (!isObjectRecord(value.metadata)) {
    return false
  }

  const hasOnlyErrorMetadataKeys = hasExactKeys(value.metadata, REQUIRED_ERROR_METADATA_KEYS)
  const hasOnlyTargetConnectorSessionMetadataKeys = hasExactKeys(
    value.metadata,
    REQUIRED_TARGET_CONNECTOR_SESSION_METADATA_KEYS,
  )

  if (!hasOnlyErrorMetadataKeys && !hasOnlyTargetConnectorSessionMetadataKeys) {
    return false
  }

  const hasKnownResult = value.metadata.result === 'failed'
  const hasKnownErrorCode = value.metadata.errorCode === EXPECTED_SERVICE_FAILURE_ERROR_CODE

  if (!hasKnownResult || !hasKnownErrorCode) {
    return false
  }

  if (hasOnlyTargetConnectorSessionMetadataKeys) {
    return isCanonicalUuidLikeString(value.metadata.targetConnectorSessionId)
  }

  return true
}

const isSuccessRouteAuditEntry = (value: unknown): value is SuccessRouteAuditEntry => {
  if (!isObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'info' || value.event !== EXPECTED_SUCCESS_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  if (!isObjectRecord(value.metadata)) {
    return false
  }

  const hasExpectedShape = hasExactKeys(value.metadata, REQUIRED_SUCCESS_METADATA_KEYS)

  if (!hasExpectedShape) {
    return false
  }

  const hasKnownResult = value.metadata.result === 'succeeded'
  const hasCanonicalTargetConnectorSessionId = isCanonicalUuidLikeString(value.metadata.targetConnectorSessionId)

  return hasKnownResult && hasCanonicalTargetConnectorSessionId
}

describe('admin reconcile completion API route', () => {
  test('accepts canonical UUID-like identifiers used by route tests', () => {
    expect(isCanonicalUuidLikeString('40000000-0000-0000-0000-000000000001')).toBe(true)
    expect(isCanonicalUuidLikeString('00000000-0000-0000-0000-000000000000')).toBe(true)
    expect(isCanonicalUuidLikeString('not-a-uuid')).toBe(false)
  })

  beforeEach(() => {
    vi.stubEnv('AUTH_SESSION_SECRET', SESSION_SECRET)

    mocks.reconcileConnectionCompletionBySessionId.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createUnavailableSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()

    vi.mocked(loadConfig).mockReturnValue({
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

    resetAdminManualReconcileRateLimitStateForTests()
  })

  test('returns unauthorized for missing authorization, emits sanitized audit, and does not allocate DB resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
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
      assertStdoutOutputIsSanitized(stdoutOutput, FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS, ['expected-token'])

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns unauthorized for a non-admin session, emits sanitized audit, and does not allocate resources', async () => {

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createBuyerSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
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
      assertStdoutOutputIsSanitized(stdoutOutput, FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS, ['expected-token'])

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns rate_limited after repeated unauthorized requests and does not allocate DB resources', async () => {
    const buildRequest = () =>
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          cookie: createBuyerSessionCookieHeader(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
      })

    expect((await POST(buildRequest())).status).toBe(403)
    expect((await POST(buildRequest())).status).toBe(403)
    expect((await POST(buildRequest())).status).toBe(403)

    const fourthResponse = await POST(buildRequest())
    const fourthBody = await fourthResponse.json()

    expect(fourthResponse.status).toBe(429)
    expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for malformed JSON and does not call supplier service', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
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
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns invalid_request for oversized declared content-length, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
        'content-length': String(OVERSIZED_BODY_BYTES),
      },
      body: JSON.stringify({ connectorSessionId: VALID_CONNECTOR_SESSION_ID }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      assertSanitizedInvalidRequestAudit(stdoutOutput)
      assertStdoutOutputIsSanitized(
        stdoutOutput,
        FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS,
        FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES,
      )

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for declared and actual content-length mismatch, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const bodyPayload = JSON.stringify({ connectorSessionId: VALID_CONNECTOR_SESSION_ID })
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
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

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      assertSanitizedInvalidRequestAudit(stdoutOutput)
      assertStdoutOutputIsSanitized(
        stdoutOutput,
        FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS,
        FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES,
      )

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for oversized body without content-length, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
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

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      assertSanitizedInvalidRequestAudit(stdoutOutput)
      assertStdoutOutputIsSanitized(
        stdoutOutput,
        FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS,
        FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES,
      )

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for unknown body keys, emits sanitized audit, and does not allocate resources', async () => {
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        connectorSessionId: '40000000-0000-0000-0000-000000000001',
        extra: 'not-allowed',
        connectorAccountRef: 'sensitive-ref',
        credential: 'sensitive-credential',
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
      assertStdoutOutputIsSanitized(
        stdoutOutput,
        FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS,
        FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES,
      )

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns invalid_request for invalid connectorSessionId and does not call supplier service', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: 'not-a-uuid' }),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
  })

  test('returns rate_limited before DB allocation after exceeding authorized route limit and emits sanitized audit', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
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
      },
    })

    const buildRequest = (index: number) =>
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          cookie: createAdminSessionCookieHeader(),
          'content-type': 'application/json',
          'x-forwarded-for': `198.51.100.${index}`,
        },
        body: JSON.stringify({ connectorSessionId: `40000000-0000-0000-0000-${String(index).padStart(12, '0')}` }),
      })

    for (let index = 1; index <= 30; index += 1) {
      const response = await POST(buildRequest(index))
      expect(response.status).toBe(200)
    }

    expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(30)

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()
    mocks.createUnavailableSupplierConnector.mockClear()
    mocks.createCLIProxySidecarConnector.mockClear()
    mocks.reconcileConnectionCompletionBySessionId.mockClear()

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    try {
      const limitedResponse = await POST(buildRequest(31))
      const limitedBody = await limitedResponse.json()

      expect(limitedResponse.status).toBe(429)
      expect(limitedBody).toEqual({ success: false, data: null, error: 'rate_limited' })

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
      assertStdoutOutputIsSanitized(stdoutOutput, FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS, ['expected-token'])

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('returns rate_limited after exceeding allowed requests for the same connectorSessionId', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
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
      },
    })

    const buildRequest = () =>
      new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
        method: 'POST',
        headers: {
          cookie: createAdminSessionCookieHeader(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
      })

    const firstResponse = await POST(buildRequest())
    expect(firstResponse.status).toBe(200)

    const secondResponse = await POST(buildRequest())
    expect(secondResponse.status).toBe(200)

    const thirdResponse = await POST(buildRequest())
    expect(thirdResponse.status).toBe(200)

    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockClear()

    const fourthResponse = await POST(buildRequest())
    const fourthBody = await fourthResponse.json()

    expect(fourthResponse.status).toBe(429)
    expect(fourthBody).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
    expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
    expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(3)
  })

  test('returns safe failure envelope for unexpected reconcile service errors and emits sanitized failure audit schema', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockRejectedValue(
      new Error(
        [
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
      ),
    )

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValue({
      end: poolEnd,
    })

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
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

      assertStdoutOutputIsSanitized(
        stdoutOutput,
        FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS,
        FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES,
      )

      expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(1)
      expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledWith({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
    }
  })

  test('forwards exact CLIProxy sidecar config (including bearerToken and allowlist identity) without leaking token', async () => {
    const syntheticSidecarBearerToken = 'synthetic-sidecar-bearer-token'
    const allowlistEntry = Object.freeze({
      protocol: 'http:' as const,
      hostname: 'localhost',
      port: '3001',
      pathPrefix: '/oauth',
    })

    const authorizationUrlAllowlist = Object.freeze([allowlistEntry])

    const cliproxySidecarConfig = Object.freeze({
      baseUrl: 'http://localhost:3001',
      timeoutMs: 1_000,
      bearerToken: syntheticSidecarBearerToken,
      authorizationUrlAllowlist,
    })

    vi.mocked(loadConfig).mockReturnValue({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: cliproxySidecarConfig,
    })

    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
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
      },
    })

    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' }),
    })

    try {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body).toMatchObject({ success: true, error: null })
      expect(JSON.stringify(body)).not.toContain(syntheticSidecarBearerToken)
      expect(mocks.createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)

      const createCLIProxySidecarConnectorArg = mocks.createCLIProxySidecarConnector.mock.calls[0]?.[0]
      expect(createCLIProxySidecarConnectorArg).toEqual({ config: cliproxySidecarConfig })
      expect(createCLIProxySidecarConnectorArg?.config).toBe(cliproxySidecarConfig)
      expect(createCLIProxySidecarConnectorArg?.config.bearerToken).toBe(syntheticSidecarBearerToken)
      expect(createCLIProxySidecarConnectorArg?.config.authorizationUrlAllowlist).toBe(authorizationUrlAllowlist)
      expect(createCLIProxySidecarConnectorArg?.config.authorizationUrlAllowlist[0]).toBe(allowlistEntry)
      expect(createCLIProxySidecarConnectorArg?.config.authorizationUrlAllowlist).toEqual([
        {
          protocol: 'http:',
          hostname: 'localhost',
          port: '3001',
          pathPrefix: '/oauth',
        },
      ])

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')
      expect(stdoutOutput).not.toContain(syntheticSidecarBearerToken)

      const stderrOutput = stderrWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')
      expect(stderrOutput).not.toContain(syntheticSidecarBearerToken)

      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
    } finally {
      stdoutWrite.mockRestore()
      stderrWrite.mockRestore()
    }
  })

  test('returns safe success envelope and emits sanitized success audit schema when authorization and payload are valid', async () => {
    mocks.reconcileConnectionCompletionBySessionId.mockResolvedValue({
      account: {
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
      },
      connectorAccountRef: 'should-never-leak',
    })

    const poolEnd = vi.fn(async () => undefined)
    mocks.createDatabasePool.mockReturnValue({
      end: poolEnd,
    })

    const connectorSessionId = '40000000-0000-0000-0000-000000000001'
    const stdoutWrite = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const request = new NextRequest('http://localhost/api/admin/supplier-connector-sessions/reconcile-completion', {
      method: 'POST',
      headers: {
        cookie: createAdminSessionCookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ connectorSessionId }),
    })

    try {
      const response = await POST(request)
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
      expect(isObjectRecord(body)).toBe(true)
      if (!isObjectRecord(body)) {
        throw new Error('Expected route response body to be an object record')
      }
      expect(hasExactKeys(body, ['success', 'data', 'error'])).toBe(true)
      expect(isObjectRecord(body.data)).toBe(true)
      if (!isObjectRecord(body.data)) {
        throw new Error('Expected route response data to be an object record')
      }
      expect(hasExactKeys(body.data, ['account'])).toBe(true)

      const serialized = JSON.stringify(body)
      expect(serialized).not.toContain('connectorAccountRef')
      expect(serialized).not.toContain('should-never-leak')

      const stdoutOutput = stdoutWrite.mock.calls
        .map((callArgs) => callArgs.map((arg) => String(arg)).join(''))
        .join('')

      const successRouteAuditEntries = collectAuditEntriesByEventAndResult(
        stdoutOutput,
        EXPECTED_SUCCESS_AUDIT_EVENT,
        'succeeded',
      )
      expect(successRouteAuditEntries.length).toBeGreaterThan(0)

      const safeSuccessRouteAuditEntries = successRouteAuditEntries.filter(isSuccessRouteAuditEntry)
      expect(safeSuccessRouteAuditEntries).toHaveLength(successRouteAuditEntries.length)
      assertEntriesDoNotContainSubstrings(safeSuccessRouteAuditEntries, FORBIDDEN_SUCCESS_AUDIT_SUBSTRINGS)
      assertEntriesDoNotContainExactValues(safeSuccessRouteAuditEntries, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)

      const matchingSuccessEntries = safeSuccessRouteAuditEntries.filter((entry) => {
        return hasExactKeys(entry.metadata, REQUIRED_SUCCESS_METADATA_KEYS) && entry.metadata.targetConnectorSessionId === connectorSessionId
      })
      expect(matchingSuccessEntries.length).toBeGreaterThan(0)

      assertStdoutOutputIsSanitized(stdoutOutput, FORBIDDEN_SUCCESS_AUDIT_SUBSTRINGS, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)

      expect(mocks.createDatabasePool).toHaveBeenCalledTimes(1)
      expect(mocks.withDatabaseClient).toHaveBeenCalledTimes(1)
      expect(mocks.createUnavailableSupplierConnector).toHaveBeenCalledTimes(1)
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledTimes(1)
      expect(mocks.reconcileConnectionCompletionBySessionId).toHaveBeenCalledWith({ connectorSessionId })
      expect(poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      stdoutWrite.mockRestore()
    }
  })
})
