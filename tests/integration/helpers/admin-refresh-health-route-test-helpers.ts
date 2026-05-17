import { expect } from 'vitest'
import {
  assertEntriesDoNotContainExactValues,
  assertEntriesDoNotContainSubstrings,
  collectAuditEntriesByEventAndResult,
  hasExactKeys,
  isCanonicalUuidLikeString,
  isObjectRecord as isAuditObjectRecord,
} from './audit-log-test-helpers'

export const EXPECTED_UNAUTHORIZED_AUDIT_EVENT = 'admin_manual_health_refresh' as const

export type UnauthorizedRouteAuditMetadata = Readonly<{
  result: 'unauthorized'
  errorCode: 'unauthorized'
}>

export type UnauthorizedRouteAuditEntry = Readonly<{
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

export const FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS = [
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

export const EXPECTED_RATE_LIMITED_AUDIT_EVENT = 'admin_manual_health_refresh' as const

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

export const FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS = [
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

export const EXPECTED_INVALID_REQUEST_AUDIT_EVENT = 'admin_manual_health_refresh' as const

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

export type InvalidRequestRouteAuditEntry = Readonly<{
  level: 'warn'
  event: typeof EXPECTED_INVALID_REQUEST_AUDIT_EVENT
  metadata: InvalidRequestRouteAuditMetadata
  timestamp: string
}>

export const FORBIDDEN_INVALID_REQUEST_AUDIT_SUBSTRINGS = [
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

export const FORBIDDEN_INVALID_REQUEST_AUDIT_EXACT_VALUES = ['sensitive-ref', 'sensitive-credential', 'expected-token'] as const

export const EXPECTED_SERVICE_FAILURE_AUDIT_EVENT = 'admin_manual_health_refresh' as const
const EXPECTED_SERVICE_FAILURE_ERROR_CODE = 'supplier_connector_operation_failed' as const
const EXPECTED_SUCCESS_AUDIT_EVENT = 'admin_manual_health_refresh' as const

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

const FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES = ['expected-token', 'Bearer expected-token', 'should-never-leak'] as const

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

type SuccessRouteAuditMetadataWithoutErrorCode = Readonly<{
  result: 'succeeded'
  targetSupplierAccountId: string
}>

type SuccessRouteAuditMetadata = SuccessRouteAuditMetadataWithoutErrorCode

type SuccessRouteAuditEntry = Readonly<{
  level: 'info'
  event: typeof EXPECTED_SUCCESS_AUDIT_EVENT
  metadata: SuccessRouteAuditMetadata
  timestamp: string
}>

export const FORBIDDEN_SERVICE_FAILURE_AUDIT_SUBSTRINGS = [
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

export const FORBIDDEN_SERVICE_FAILURE_AUDIT_EXACT_VALUES = [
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
const REQUIRED_SUCCESS_METADATA_KEYS = ['result', 'targetSupplierAccountId'] as const

export const SUCCESS_REFRESH_HEALTH_SERVICE_RESULT = {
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
  connectorAccountRef: 'should-never-leak',
} as const

export const isUnauthorizedRouteAuditEntry = (value: unknown): value is UnauthorizedRouteAuditEntry => {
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

export const isRateLimitedRouteAuditEntry = (value: unknown): value is RateLimitedRouteAuditEntry => {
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

export const isInvalidRequestRouteAuditEntry = (value: unknown): value is InvalidRequestRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'warn' || value.event !== EXPECTED_INVALID_REQUEST_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  return isInvalidRequestRouteAuditMetadata(value.metadata)
}

export const isExpectedUnauthorizedRouteAuditEntry = (entry: UnauthorizedRouteAuditEntry): boolean => {
  return (
    entry.level === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.level &&
    entry.event === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.event &&
    entry.metadata.result === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.result &&
    entry.metadata.errorCode === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.errorCode
  )
}

export const isServiceFailureRouteAuditEntry = (value: unknown): value is ServiceFailureRouteAuditEntry => {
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

const isSuccessRouteAuditEntry = (value: unknown): value is SuccessRouteAuditEntry => {
  if (!isAuditObjectRecord(value) || !hasExactKeys(value, REQUIRED_ROUTE_AUDIT_ENTRY_KEYS)) {
    return false
  }

  if (value.level !== 'info' || value.event !== EXPECTED_SUCCESS_AUDIT_EVENT || typeof value.timestamp !== 'string') {
    return false
  }

  if (!isAuditObjectRecord(value.metadata)) {
    return false
  }

  const hasExpectedShape = hasExactKeys(value.metadata, REQUIRED_SUCCESS_METADATA_KEYS)

  if (!hasExpectedShape) {
    return false
  }

  const hasKnownResult = value.metadata.result === 'succeeded'
  const hasCanonicalTargetSupplierAccountId = isCanonicalUuidLikeString(value.metadata.targetSupplierAccountId)

  return hasKnownResult && hasCanonicalTargetSupplierAccountId
}

const FORBIDDEN_SUCCESS_RESPONSE_SUBSTRINGS = [
  '"stack"',
  '"cause"',
  '"requestbody"',
  '"request_body"',
  '"request-body"',
  '"credential"',
  '"credentials"',
  '"apikey"',
  '"api_key"',
  '"api-key"',
  '"secret"',
  '"password"',
  '"sessiontoken"',
  '"session_token"',
  '"session-token"',
  '"set-cookie"',
  '"setcookie"',
  '"cookie"',
  '"token"',
  '"authorization"',
  '"connectorref"',
  '"connector_ref"',
  '"connector-ref"',
  '"connectoraccountref"',
  '"connector_account_ref"',
  '"connector-account-ref"',
] as const

const FORBIDDEN_SUCCESS_STDERR_SUBSTRINGS = [
  'expected-token',
  'bearer expected-token',
  'should-never-leak',
  'stack',
  '"stack"',
  'cause',
  '"cause"',
  'requestbody',
  'request_body',
  'request-body',
  '"requestbody"',
  '"request_body"',
  '"request-body"',
  'credential',
  'credentials',
  '"credential"',
  '"credentials"',
  'token',
  'bearer',
  'authorization',
  '"authorization"',
  'apikey',
  'api_key',
  'api-key',
  '"apikey"',
  '"api_key"',
  '"api-key"',
  'secret',
  '"secret"',
  'password',
  '"password"',
  'sessiontoken',
  'session_token',
  'session-token',
  '"sessiontoken"',
  '"session_token"',
  '"session-token"',
  'cookie',
  'set-cookie',
  'setcookie',
  '"cookie"',
  '"set-cookie"',
  '"setcookie"',
  'connectorref',
  'connector_ref',
  'connector-ref',
  'connectoraccountref',
  'connector_account_ref',
  'connector-account-ref',
  '"connectorref"',
  '"connector_ref"',
  '"connector-ref"',
  '"connectoraccountref"',
  '"connector_account_ref"',
  '"connector-account-ref"',
] as const

export const stringifyCapturedOutput = (calls: ReadonlyArray<ReadonlyArray<unknown>>): string => {
  return calls.map((callArgs) => callArgs.map((arg) => String(arg)).join('')).join('')
}

const assertOutputHasNoExactValueLeaks = (output: string, forbiddenExactValues: readonly string[]): void => {
  for (const exactValue of forbiddenExactValues) {
    expect(output).not.toContain(exactValue)
  }
}

const assertOutputHasNoCaseInsensitiveSubstringLeaks = (output: string, forbiddenSubstrings: readonly string[]): void => {
  const lowerCasedOutput = output.toLowerCase()

  for (const forbiddenSubstring of forbiddenSubstrings) {
    expect(lowerCasedOutput).not.toContain(forbiddenSubstring)
  }
}

export const assertSuccessResponseEnvelopeAndRedaction = (body: unknown): void => {
  expect(isAuditObjectRecord(body)).toBe(true)
  if (!isAuditObjectRecord(body)) {
    throw new Error('Expected success response body to be an object')
  }

  expect(hasExactKeys(body, ['success', 'data', 'error'])).toBe(true)
  expect(body.success).toBe(true)
  expect(body.error).toBeNull()
  expect(isAuditObjectRecord(body.data)).toBe(true)
  if (!isAuditObjectRecord(body.data)) {
    throw new Error('Expected success response data to be an object')
  }

  expect(hasExactKeys(body.data, ['account'])).toBe(true)

  expect(body).toMatchObject({
    success: true,
    data: {
      account: {
        id: '40000000-0000-0000-0000-000000000101',
        lastTokenRefreshAt: null,
      },
    },
    error: null,
  })

  const serializedBody = JSON.stringify(body)
  assertOutputHasNoExactValueLeaks(serializedBody, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)
  assertOutputHasNoCaseInsensitiveSubstringLeaks(serializedBody, FORBIDDEN_SUCCESS_RESPONSE_SUBSTRINGS)
}

export const assertSingleSanitizedSuccessAuditEntry = (stdoutOutput: string, supplierAccountId: string): void => {
  assertOutputHasNoExactValueLeaks(stdoutOutput, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)

  const successRouteAuditEntries = collectAuditEntriesByEventAndResult(stdoutOutput, EXPECTED_SUCCESS_AUDIT_EVENT, 'succeeded')
  expect(successRouteAuditEntries).toHaveLength(1)

  const safeSuccessRouteAuditEntries = successRouteAuditEntries.filter(isSuccessRouteAuditEntry)
  expect(safeSuccessRouteAuditEntries).toHaveLength(successRouteAuditEntries.length)
  assertEntriesDoNotContainSubstrings(safeSuccessRouteAuditEntries, FORBIDDEN_SUCCESS_AUDIT_SUBSTRINGS)
  assertEntriesDoNotContainExactValues(safeSuccessRouteAuditEntries, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)

  const [singleSuccessRouteAuditEntry] = safeSuccessRouteAuditEntries
  expect(hasExactKeys(singleSuccessRouteAuditEntry.metadata, REQUIRED_SUCCESS_METADATA_KEYS)).toBe(true)
  expect(singleSuccessRouteAuditEntry.metadata.targetSupplierAccountId).toBe(supplierAccountId)
}

export const assertStderrHasNoSuccessLeaks = (stderrOutput: string): void => {
  assertOutputHasNoExactValueLeaks(stderrOutput, FORBIDDEN_SUCCESS_AUDIT_EXACT_VALUES)

  if (stderrOutput.length === 0) {
    expect(stderrOutput).toBe('')
    return
  }

  assertOutputHasNoCaseInsensitiveSubstringLeaks(stderrOutput, FORBIDDEN_SUCCESS_STDERR_SUBSTRINGS)
}
