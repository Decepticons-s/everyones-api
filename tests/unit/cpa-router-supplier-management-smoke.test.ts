import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'

import type { CLIProxySidecarConfig } from '@/modules/connector/cliproxy-sidecar-connector'
import type { SupplierService } from '@/modules/suppliers/supplier-service'
import {
  assertCpaManagementRuntimeConfigured,
  assertEnabledSupplierManagementSmokeEnv,
  createAuthorizationUrlPolicyFromConfig,
  readSupplierManagementSmokeEnv,
  runSupplierManagementSmoke,
  sanitizeSmokeError,
  serializeSmokeResult,
} from '../../scripts/cpa-router-supplier-management-smoke'

interface PackageJson {
  scripts?: Record<string, string>
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageJson
}

const cpaRuntimeConfig = Object.freeze({
  baseUrl: 'http://cpa-router:8080',
  timeoutMs: 5000,
  authorizationUrlAllowlist: Object.freeze([
    Object.freeze({ protocol: 'https:' as const, hostname: 'auth.openai.com', pathPrefix: '/' }),
    Object.freeze({ protocol: 'https:' as const, hostname: 'claude.ai', pathPrefix: '/' }),
    Object.freeze({ protocol: 'https:' as const, hostname: 'accounts.google.com', pathPrefix: '/' }),
  ]),
  managementBaseUrl: 'http://cpa-router:8080',
  managementBearerToken: 'internal-cpa-token',
  streamingBaseUrl: 'http://cpa-router:8080',
  streamingBearerToken: 'internal-cpa-token',
} satisfies CLIProxySidecarConfig)

function createSupplierService(overrides: Partial<SupplierService> = {}): SupplierService {
  return Object.freeze({
    startConnection: vi.fn(async () =>
      Object.freeze({
        status: 'started' as const,
        connectorType: 'cliproxy_sidecar' as const,
        provider: 'openai' as const,
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'private-session-ref',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    ),
    completeConnection: vi.fn(async () =>
      Object.freeze({
        account: Object.freeze({
          id: 'supplier-account-1',
          supplierUserId: 'supplier-user-1',
          provider: 'openai' as const,
          planTier: 'plus',
          accountLabel: 'Production OpenAI',
          connectorType: 'cliproxy_sidecar' as const,
          status: 'connected' as const,
          healthState: 'unknown' as const,
          lastHealthCheckAt: null,
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          failureCountRecent: 0,
          latencyEwmaMs: null,
          createdAt: '2026-05-22T00:00:00.000Z',
          updatedAt: '2026-05-22T00:00:00.000Z',
          disabledAt: null,
        }),
      }),
    ),
    reconcileConnectionCompletion: vi.fn(),
    reconcileConnectionCompletionBySessionId: vi.fn(),
    refreshHealth: vi.fn(async () =>
      Object.freeze({
        status: 'checked' as const,
        healthState: 'healthy' as const,
        supportedModels: Object.freeze(['gpt-5.5']),
        checkedAt: '2026-05-22T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    ),
    refreshHealthByAccountId: vi.fn(),
    listAccountViews: vi.fn(),
    ...overrides,
  })
}

describe('CPA router supplier management smoke workflow', () => {
  test('exposes an opt-in package script for the operator smoke', () => {
    const packageJson = readPackageJson()

    expect(packageJson.scripts?.['cpa-router:supplier-management-smoke']).toBe('tsx scripts/cpa-router-supplier-management-smoke.ts')
  })

  test('skips by default without requiring real credentials or app config', async () => {
    const env = readSupplierManagementSmokeEnv(Object.freeze({}))
    const service = createSupplierService()

    const result = await runSupplierManagementSmoke({ env, service })

    expect(result).toEqual({
      status: 'skipped',
      reason: 'Set CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE=1 to run the operator-only CPA supplier management smoke.',
    })
    expect(service.startConnection).not.toHaveBeenCalled()
    expect(service.completeConnection).not.toHaveBeenCalled()
    expect(service.refreshHealth).not.toHaveBeenCalled()
  })

  test('fails fast when enabled without a configured CPA management runtime', () => {
    const legacyOnlyConfig = Object.freeze({
      baseUrl: 'http://sidecar:9090',
      timeoutMs: 5000,
      authorizationUrlAllowlist: Object.freeze([]),
      bearerToken: 'legacy-sidecar-token',
      allowHttp: true,
    } satisfies CLIProxySidecarConfig)

    expect(() => assertCpaManagementRuntimeConfigured(null)).toThrow(
      'CPA supplier management smoke requires CPA_ROUTER_BASE_URL and CPA_ROUTER_INTERNAL_BEARER_TOKEN.',
    )
    expect(() => assertCpaManagementRuntimeConfigured(legacyOnlyConfig)).toThrow(
      'CPA supplier management smoke requires CPA_ROUTER_BASE_URL and CPA_ROUTER_INTERNAL_BEARER_TOKEN.',
    )
    expect(() => assertCpaManagementRuntimeConfigured(cpaRuntimeConfig)).not.toThrow()
  })

  test('validates explicit phase prerequisites when the smoke is enabled', () => {
    const startEnv = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'start',
      }),
    )
    const completeEnv = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'complete',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID: 'supplier-user-1',
      }),
    )
    const refreshEnv = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'refresh-health',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID: 'supplier-user-1',
      }),
    )

    expect(() => assertEnabledSupplierManagementSmokeEnv(startEnv)).toThrow(
      'CPA supplier management smoke start phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID.',
    )
    expect(() => assertEnabledSupplierManagementSmokeEnv(completeEnv)).toThrow(
      'CPA supplier management smoke complete phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_CONNECTOR_SESSION_REF.',
    )
    expect(() => assertEnabledSupplierManagementSmokeEnv(refreshEnv)).toThrow(
      'CPA supplier management smoke refresh-health phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_ACCOUNT_ID.',
    )
  })

  test('derives supplier authorization URL policy from the configured allowlist', () => {
    expect(createAuthorizationUrlPolicyFromConfig(cpaRuntimeConfig)).toEqual({
      allowedEntries: [
        { protocol: 'https:', hostname: 'auth.openai.com', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'claude.ai', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'accounts.google.com', pathPrefix: '/' },
      ],
    })
  })

  test('runs start phase through the supplier service and omits private session refs from output', async () => {
    const env = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'start',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID: 'supplier-user-1',
      }),
    )
    const service = createSupplierService()

    const result = await runSupplierManagementSmoke({ env, service })
    const serialized = serializeSmokeResult(result)

    expect(service.startConnection).toHaveBeenCalledWith({ supplierUserId: 'supplier-user-1', provider: 'openai' })
    expect(result).toMatchObject({
      status: 'ok',
      phase: 'start',
      provider: 'openai',
      oauthStartUrl: 'https://connect.example.com/oauth/start?state=abc',
      expiresAt: '2099-01-01T00:15:00.000Z',
    })
    expect(serialized).not.toContain('private-session-ref')
    expect(serialized).not.toContain('internal-cpa-token')
  })

  test('runs complete phase through the supplier service without printing connector credentials', async () => {
    const env = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'complete',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID: 'supplier-user-1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_CONNECTOR_SESSION_REF: 'private-session-ref',
      }),
    )
    const service = createSupplierService()

    const result = await runSupplierManagementSmoke({ env, service })
    const serialized = serializeSmokeResult(result)

    expect(service.completeConnection).toHaveBeenCalledWith({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: 'private-session-ref',
    })
    expect(result).toMatchObject({ status: 'ok', phase: 'complete', account: { id: 'supplier-account-1', status: 'connected' } })
    expect(serialized).not.toMatch(/connectorAccountRef|encryptedCredentialRef|kms:\/\//i)
    expect(serialized).not.toContain('private-session-ref')
  })

  test('runs refresh-health phase through the supplier service with account-only operator input', async () => {
    const env = readSupplierManagementSmokeEnv(
      Object.freeze({
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE: '1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE: 'refresh-health',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID: 'supplier-user-1',
        CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_ACCOUNT_ID: 'supplier-account-1',
      }),
    )
    const service = createSupplierService()

    const result = await runSupplierManagementSmoke({ env, service })

    expect(service.refreshHealth).toHaveBeenCalledWith({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })
    expect(result).toEqual({
      status: 'ok',
      phase: 'refresh-health',
      health: {
        status: 'checked',
        healthState: 'healthy',
        supportedModelCount: 1,
        checkedAt: '2026-05-22T00:01:00.000Z',
      },
    })
  })

  test('sanitizes smoke errors before writing operator output', () => {
    const error = new Error(
      'failed with Bearer internal-cpa-token, connectorAccountRef=cpa-account-1, connectorSessionRef=private-session-ref, authFile=openai-auth.json, encryptedCredentialRef=kms://credential-ref-1',
    )

    const sanitized = sanitizeSmokeError(error, ['internal-cpa-token', 'cpa-account-1', 'private-session-ref'])

    expect(sanitized.message).toBe(
      'CPA supplier management smoke failed after prerequisites were accepted. Sensitive upstream details were suppressed; check the internal CPA router, database, and provider OAuth state before retrying.',
    )
    expect(sanitized.message).not.toContain('internal-cpa-token')
    expect(sanitized.message).not.toContain('cpa-account-1')
    expect(sanitized.message).not.toContain('private-session-ref')
    expect(sanitized.message).not.toContain('openai-auth.json')
    expect(sanitized.message).not.toContain('kms://credential-ref-1')
  })

  test('preserves known safe prerequisite errors for actionable operator output', () => {
    const error = new Error('CPA supplier management smoke requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE=start|complete|refresh-health.')

    const sanitized = sanitizeSmokeError(error, [])

    expect(sanitized.message).toBe('CPA supplier management smoke requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE=start|complete|refresh-health.')
  })
})
