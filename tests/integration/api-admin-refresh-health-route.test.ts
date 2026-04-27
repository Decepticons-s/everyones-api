import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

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

const isObjectRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null
}

const hasExactKeys = (value: Record<string, unknown>, expectedKeys: ReadonlyArray<string>): boolean => {
  const actualKeys = Object.keys(value)
  return actualKeys.length === expectedKeys.length && actualKeys.every((key) => expectedKeys.includes(key))
}

const isUnauthorizedRouteAuditEntry = (value: unknown): value is UnauthorizedRouteAuditEntry => {
  if (!isObjectRecord(value)) {
    return false
  }

  if (!hasExactKeys(value, ['level', 'event', 'metadata', 'timestamp'])) {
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

  if (!isObjectRecord(value.metadata)) {
    return false
  }

  if (!hasExactKeys(value.metadata, ['result', 'errorCode'])) {
    return false
  }

  return value.metadata.result === 'unauthorized' && value.metadata.errorCode === 'unauthorized'
}

const isUnauthorizedEventForAdminManualHealthRefresh = (value: unknown): boolean => {
  if (!isObjectRecord(value)) {
    return false
  }

  if (value.event !== EXPECTED_UNAUTHORIZED_AUDIT_EVENT) {
    return false
  }

  if (!isObjectRecord(value.metadata)) {
    return false
  }

  return value.metadata.result === 'unauthorized'
}

const collectUnauthorizedRouteAuditEntries = (stdoutOutput: string): ReadonlyArray<unknown> => {
  return stdoutOutput
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      try {
        const parsed: unknown = JSON.parse(line)
        return isUnauthorizedEventForAdminManualHealthRefresh(parsed) ? [parsed] : []
      } catch {
        return []
      }
    })
}

const isRateLimitedEventForAdminManualHealthRefresh = (value: unknown): boolean => {
  if (!isObjectRecord(value)) {
    return false
  }

  if (value.event !== EXPECTED_RATE_LIMITED_AUDIT_EVENT) {
    return false
  }

  if (!isObjectRecord(value.metadata)) {
    return false
  }

  return value.metadata.result === 'rate_limited'
}

const isRateLimitedRouteAuditMetadata = (value: unknown): value is RateLimitedRouteAuditMetadata => {
  if (!isObjectRecord(value)) {
    return false
  }

  const hasWithoutTargetShape =
    hasExactKeys(value, ['result', 'errorCode']) &&
    value.result === 'rate_limited' &&
    value.errorCode === 'rate_limited'

  if (hasWithoutTargetShape) {
    return true
  }

  const hasWithTargetShape =
    hasExactKeys(value, ['result', 'targetSupplierAccountId', 'errorCode']) &&
    value.result === 'rate_limited' &&
    typeof value.targetSupplierAccountId === 'string' &&
    value.targetSupplierAccountId.length > 0 &&
    value.errorCode === 'rate_limited'

  return hasWithTargetShape
}

const isRateLimitedRouteAuditEntry = (value: unknown): value is RateLimitedRouteAuditEntry => {
  if (!isObjectRecord(value)) {
    return false
  }

  if (!hasExactKeys(value, ['level', 'event', 'metadata', 'timestamp'])) {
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

const collectRateLimitedRouteAuditEntries = (stdoutOutput: string): ReadonlyArray<unknown> => {
  return stdoutOutput
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      try {
        const parsed: unknown = JSON.parse(line)
        return isRateLimitedEventForAdminManualHealthRefresh(parsed) ? [parsed] : []
      } catch {
        return []
      }
    })
}

const assertAllRateLimitedRouteAuditEntriesAreSanitized = (
  entries: ReadonlyArray<RateLimitedRouteAuditEntry>,
): void => {
  const normalizedEntries = entries.map((entry) => JSON.stringify(entry).toLowerCase())

  for (const normalizedEntry of normalizedEntries) {
    for (const forbiddenSubstring of FORBIDDEN_RATE_LIMITED_AUDIT_SUBSTRINGS) {
      expect(normalizedEntry).not.toContain(forbiddenSubstring)
    }
  }
}

const isExpectedUnauthorizedRouteAuditEntry = (entry: UnauthorizedRouteAuditEntry): boolean => {
  return (
    entry.level === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.level &&
    entry.event === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.event &&
    entry.metadata.result === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.result &&
    entry.metadata.errorCode === EXPECTED_UNAUTHORIZED_ROUTE_AUDIT_ENTRY.metadata.errorCode
  )
}

const assertAllUnauthorizedRouteAuditEntriesAreSanitized = (entries: ReadonlyArray<UnauthorizedRouteAuditEntry>): void => {
  const normalizedEntries = entries.map((entry) => JSON.stringify(entry).toLowerCase())

  for (const normalizedEntry of normalizedEntries) {
    for (const forbiddenSubstring of FORBIDDEN_UNAUTHORIZED_AUDIT_SUBSTRINGS) {
      expect(normalizedEntry).not.toContain(forbiddenSubstring)
    }
  }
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

      const unauthorizedRouteAuditEntries = collectUnauthorizedRouteAuditEntries(stdoutOutput)

      expect(unauthorizedRouteAuditEntries.length).toBeGreaterThan(0)
      const safeUnauthorizedRouteAuditEntries = unauthorizedRouteAuditEntries.filter(isUnauthorizedRouteAuditEntry)
      expect(safeUnauthorizedRouteAuditEntries).toHaveLength(unauthorizedRouteAuditEntries.length)
      expect(safeUnauthorizedRouteAuditEntries.some(isExpectedUnauthorizedRouteAuditEntry)).toBe(true)
      assertAllUnauthorizedRouteAuditEntriesAreSanitized(safeUnauthorizedRouteAuditEntries)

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

      const unauthorizedRouteAuditEntries = collectUnauthorizedRouteAuditEntries(stdoutOutput)

      expect(unauthorizedRouteAuditEntries.length).toBeGreaterThan(0)
      const safeUnauthorizedRouteAuditEntries = unauthorizedRouteAuditEntries.filter(isUnauthorizedRouteAuditEntry)
      expect(safeUnauthorizedRouteAuditEntries).toHaveLength(unauthorizedRouteAuditEntries.length)
      expect(safeUnauthorizedRouteAuditEntries.some(isExpectedUnauthorizedRouteAuditEntry)).toBe(true)
      assertAllUnauthorizedRouteAuditEntriesAreSanitized(safeUnauthorizedRouteAuditEntries)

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

  test('returns invalid_request for unknown body keys and does not allocate DB or connector resources', async () => {
    const request = new NextRequest('http://localhost/api/admin/supplier-accounts/refresh-health', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' }),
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

      const rateLimitedRouteAuditEntries = collectRateLimitedRouteAuditEntries(stdoutOutput)
      expect(rateLimitedRouteAuditEntries.length).toBeGreaterThan(0)

      const safeRateLimitedRouteAuditEntries = rateLimitedRouteAuditEntries.filter(isRateLimitedRouteAuditEntry)
      expect(safeRateLimitedRouteAuditEntries).toHaveLength(rateLimitedRouteAuditEntries.length)
      assertAllRateLimitedRouteAuditEntriesAreSanitized(safeRateLimitedRouteAuditEntries)

      expect(mocks.createDatabasePool).not.toHaveBeenCalled()
      expect(mocks.withDatabaseClient).not.toHaveBeenCalled()
      expect(mocks.createUnavailableSupplierConnector).not.toHaveBeenCalled()
      expect(mocks.createCLIProxySidecarConnector).not.toHaveBeenCalled()
      expect(mocks.refreshHealthByAccountId).not.toHaveBeenCalled()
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
