import { loadEnvConfig } from '@next/env'

import { loadConfig, type AppConfig } from '@/config/env'
import { createCLIProxySidecarConnector, type CLIProxySidecarConfig } from '@/modules/connector/cliproxy-sidecar-connector'
import type { ConnectorAuthorizationUrlPolicy } from '@/modules/connector/connector-safety'
import type { ConnectorHealthState, SupportedSupplierProvider } from '@/modules/connector/supplier-connector'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService, type SupplierService } from '@/modules/suppliers/supplier-service'
import type { SupplierAccountStatus } from '@/modules/suppliers/supplier-types'

export type SupplierManagementSmokePhase = 'start' | 'complete' | 'refresh-health'

export type SupplierManagementSmokeEnv = Readonly<{
  isEnabled: boolean
  phase: SupplierManagementSmokePhase | null
  provider: SupportedSupplierProvider
  supplierUserId: string
  connectorSessionRef: string
  supplierAccountId: string
}>

type SupplierManagementSmokeResult =
  | Readonly<{
      status: 'skipped'
      reason: string
    }>
  | Readonly<{
      status: 'ok'
      phase: 'start'
      provider: SupportedSupplierProvider
      oauthStartUrl: string
      expiresAt: string
      nextStep: string
    }>
  | Readonly<{
      status: 'ok'
      phase: 'complete'
      account: SafeSupplierAccountSummary
      nextStep: string
    }>
  | Readonly<{
      status: 'ok'
      phase: 'refresh-health'
      health: Readonly<{
        status: 'checked'
        healthState: ConnectorHealthState
        supportedModelCount: number
        checkedAt: string
        safeMessage?: string
      }>
    }>

type SafeSupplierAccountSummary = Readonly<{
  id: string
  provider: SupportedSupplierProvider
  planTier: string | null
  accountLabel: string
  status: SupplierAccountStatus
  healthState: ConnectorHealthState
}>

const ENABLE_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE'
const PHASE_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE'
const SUPPLIER_USER_ID_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID'
const CONNECTOR_SESSION_REF_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_CONNECTOR_SESSION_REF'
const SUPPLIER_ACCOUNT_ID_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_ACCOUNT_ID'
const PROVIDER_ENV_NAME = 'CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PROVIDER'
const SKIP_REASON = 'Set CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE=1 to run the operator-only CPA supplier management smoke.'
const CLIPROXY_CONFIG_ERROR_MESSAGE = 'CPA supplier management smoke requires CLIPROXY sidecar config.'
const CPA_RUNTIME_CONFIG_ERROR_MESSAGE = 'CPA supplier management smoke requires CPA_ROUTER_BASE_URL and CPA_ROUTER_INTERNAL_BEARER_TOKEN.'
const MISSING_PHASE_ERROR_MESSAGE = 'CPA supplier management smoke requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_PHASE=start|complete|refresh-health.'
const INVALID_PHASE_ERROR_MESSAGE = 'CPA supplier management smoke phase must be one of start, complete, refresh-health.'
const INVALID_PROVIDER_ERROR_MESSAGE = 'CPA supplier management smoke provider must be one of openai, anthropic, gemini.'
const START_SUPPLIER_USER_ID_ERROR_MESSAGE = 'CPA supplier management smoke start phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID.'
const COMPLETE_SUPPLIER_USER_ID_ERROR_MESSAGE = 'CPA supplier management smoke complete phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID.'
const COMPLETE_CONNECTOR_SESSION_REF_ERROR_MESSAGE = 'CPA supplier management smoke complete phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_CONNECTOR_SESSION_REF.'
const REFRESH_SUPPLIER_USER_ID_ERROR_MESSAGE = 'CPA supplier management smoke refresh-health phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_USER_ID.'
const REFRESH_SUPPLIER_ACCOUNT_ID_ERROR_MESSAGE = 'CPA supplier management smoke refresh-health phase requires CPA_ROUTER_SUPPLIER_MANAGEMENT_SMOKE_SUPPLIER_ACCOUNT_ID.'
const GENERIC_SMOKE_FAILURE_MESSAGE =
  'CPA supplier management smoke failed after prerequisites were accepted. Sensitive upstream details were suppressed; check the internal CPA router, database, and provider OAuth state before retrying.'
const SAFE_SMOKE_ERROR_MESSAGES = Object.freeze([
  CLIPROXY_CONFIG_ERROR_MESSAGE,
  CPA_RUNTIME_CONFIG_ERROR_MESSAGE,
  MISSING_PHASE_ERROR_MESSAGE,
  INVALID_PHASE_ERROR_MESSAGE,
  INVALID_PROVIDER_ERROR_MESSAGE,
  START_SUPPLIER_USER_ID_ERROR_MESSAGE,
  COMPLETE_SUPPLIER_USER_ID_ERROR_MESSAGE,
  COMPLETE_CONNECTOR_SESSION_REF_ERROR_MESSAGE,
  REFRESH_SUPPLIER_USER_ID_ERROR_MESSAGE,
  REFRESH_SUPPLIER_ACCOUNT_ID_ERROR_MESSAGE,
] as const)
const PROVIDERS = Object.freeze(['openai', 'anthropic', 'gemini'] as const)
const PHASES = Object.freeze(['start', 'complete', 'refresh-health'] as const)
const LOCAL_AUTHORIZATION_HOSTS = Object.freeze(['localhost', '127.0.0.1', '[::1]', '::1'])

export function readSupplierManagementSmokeEnv(env: Readonly<Record<string, string | undefined>> = process.env): SupplierManagementSmokeEnv {
  const isEnabled = env[ENABLE_ENV_NAME] === '1'

  return Object.freeze({
    isEnabled,
    phase: parseSmokePhase(readEnvValue(env, PHASE_ENV_NAME), isEnabled),
    provider: parseProvider(readEnvValue(env, PROVIDER_ENV_NAME), isEnabled),
    supplierUserId: readEnvValue(env, SUPPLIER_USER_ID_ENV_NAME),
    connectorSessionRef: readEnvValue(env, CONNECTOR_SESSION_REF_ENV_NAME),
    supplierAccountId: readEnvValue(env, SUPPLIER_ACCOUNT_ID_ENV_NAME),
  })
}

export function assertCpaManagementRuntimeConfigured(config: CLIProxySidecarConfig | null): asserts config is CLIProxySidecarConfig {
  if (!config) {
    throw new Error(CLIPROXY_CONFIG_ERROR_MESSAGE)
  }

  if (!config.managementBaseUrl || !config.managementBearerToken) {
    throw new Error(CPA_RUNTIME_CONFIG_ERROR_MESSAGE)
  }
}

export function assertEnabledSupplierManagementSmokeEnv(env: SupplierManagementSmokeEnv): void {
  if (!env.isEnabled) {
    return
  }

  if (!env.phase) {
    throw new Error(MISSING_PHASE_ERROR_MESSAGE)
  }

  if (env.phase === 'start') {
    requireEnvValue(env.supplierUserId, START_SUPPLIER_USER_ID_ERROR_MESSAGE)
    return
  }

  if (env.phase === 'complete') {
    requireEnvValue(env.supplierUserId, COMPLETE_SUPPLIER_USER_ID_ERROR_MESSAGE)
    requireEnvValue(env.connectorSessionRef, COMPLETE_CONNECTOR_SESSION_REF_ERROR_MESSAGE)
    return
  }

  requireEnvValue(env.supplierUserId, REFRESH_SUPPLIER_USER_ID_ERROR_MESSAGE)
  requireEnvValue(env.supplierAccountId, REFRESH_SUPPLIER_ACCOUNT_ID_ERROR_MESSAGE)
}

export function createAuthorizationUrlPolicyFromConfig(config: CLIProxySidecarConfig): ConnectorAuthorizationUrlPolicy {
  const allowedHttpsHosts = [
    ...new Set(
      config.authorizationUrlAllowlist
        .filter((entry) => entry.protocol === 'https:')
        .map((entry) => entry.hostname.toLowerCase()),
    ),
  ]
  const allowLocalHttp = config.authorizationUrlAllowlist.some(
    (entry) => entry.protocol === 'http:' && LOCAL_AUTHORIZATION_HOSTS.includes(entry.hostname.toLowerCase()),
  )

  return Object.freeze({
    allowedHttpsHosts: Object.freeze(allowedHttpsHosts),
    allowLocalHttp,
  })
}

export async function runSupplierManagementSmoke({
  env,
  service,
}: Readonly<{
  env: SupplierManagementSmokeEnv
  service: SupplierService
}>): Promise<SupplierManagementSmokeResult> {
  if (!env.isEnabled) {
    return Object.freeze({ status: 'skipped' as const, reason: SKIP_REASON })
  }

  assertEnabledSupplierManagementSmokeEnv(env)

  if (env.phase === 'start') {
    const result = await service.startConnection({ supplierUserId: env.supplierUserId, provider: env.provider })

    return Object.freeze({
      status: 'ok' as const,
      phase: 'start' as const,
      provider: result.provider,
      oauthStartUrl: result.authorizationUrl,
      expiresAt: result.expiresAt,
      nextStep: 'Complete provider OAuth, then run the complete phase with the private session reference from trusted operator storage.',
    })
  }

  if (env.phase === 'complete') {
    const result = await service.completeConnection({
      supplierUserId: env.supplierUserId,
      provider: env.provider,
      connectorSessionRef: env.connectorSessionRef,
    })

    return Object.freeze({
      status: 'ok' as const,
      phase: 'complete' as const,
      account: summarizeSupplierAccount(result.account),
      nextStep: 'Run the refresh-health phase with the supplier account id after confirming the account is safe to refresh.',
    })
  }

  const result = await service.refreshHealth({ supplierUserId: env.supplierUserId, supplierAccountId: env.supplierAccountId })

  return Object.freeze({
    status: 'ok' as const,
    phase: 'refresh-health' as const,
    health: Object.freeze({
      status: 'checked' as const,
      healthState: result.healthState,
      supportedModelCount: result.supportedModels.length,
      checkedAt: result.checkedAt,
      ...(result.safeMessage ? { safeMessage: result.safeMessage } : {}),
    }),
  })
}

export function serializeSmokeResult(result: SupplierManagementSmokeResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizeSmokeError(error: unknown, sensitiveValues: readonly string[]): Error {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const sanitizedMessage = redactSensitiveSmokeErrorMessage(rawMessage, sensitiveValues)

  if (SAFE_SMOKE_ERROR_MESSAGES.some((safeMessage) => safeMessage === sanitizedMessage)) {
    return new Error(sanitizedMessage)
  }

  return new Error(GENERIC_SMOKE_FAILURE_MESSAGE)
}

function redactSensitiveSmokeErrorMessage(message: string, sensitiveValues: readonly string[]): string {
  const exactRedactedMessage = sensitiveValues
    .filter((value) => value.length > 0)
    .reduce((redactedMessage, sensitiveValue) => redactedMessage.replaceAll(sensitiveValue, '[REDACTED]'), message)
  const keyValueRedactedMessage = exactRedactedMessage.replace(
    /(authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret|connectorAccountRef|connectorSessionRef|encryptedCredentialRef|authId|executionSessionId|auth(?:_|-|\s)?file(?:_|-|\s)?(?:name|path)?|oauth(?:_|-|\s)?credential)\s*[:=]\s*("[^"\r\n]*"|'[^'\r\n]*'|Bearer\s+[^\s,;]+|[^\s,;]+)/gi,
    '$1=[REDACTED]',
  )

  return keyValueRedactedMessage.replace(/kms:\/\/[^\s"'`,;]+/gi, '[REDACTED]')
}

function readEnvValue(env: Readonly<Record<string, string | undefined>>, name: string): string {
  return (env[name] ?? '').trim()
}

function parseSmokePhase(rawPhase: string, isEnabled: boolean): SupplierManagementSmokeEnv['phase'] {
  if (!rawPhase) {
    return null
  }

  if (isSmokePhase(rawPhase)) {
    return rawPhase
  }

  if (isEnabled) {
    throw new Error(INVALID_PHASE_ERROR_MESSAGE)
  }

  return null
}

function parseProvider(rawProvider: string, isEnabled: boolean): SupportedSupplierProvider {
  if (!rawProvider) {
    return 'openai'
  }

  if (isSupportedSupplierProvider(rawProvider)) {
    return rawProvider
  }

  if (isEnabled) {
    throw new Error(INVALID_PROVIDER_ERROR_MESSAGE)
  }

  return 'openai'
}

function isSmokePhase(value: string): value is SupplierManagementSmokePhase {
  return PHASES.some((phase) => phase === value)
}

function isSupportedSupplierProvider(value: string): value is SupportedSupplierProvider {
  return PROVIDERS.some((provider) => provider === value)
}

function requireEnvValue(value: string, message: string): void {
  if (!value) {
    throw new Error(message)
  }
}

function summarizeSupplierAccount(account: Awaited<ReturnType<SupplierService['completeConnection']>>['account']): SafeSupplierAccountSummary {
  return Object.freeze({
    id: account.id,
    provider: account.provider,
    planTier: account.planTier,
    accountLabel: account.accountLabel,
    status: account.status,
    healthState: account.healthState,
  })
}

async function runSmokeWithAppConfig(env: SupplierManagementSmokeEnv, appConfig: AppConfig): Promise<SupplierManagementSmokeResult> {
  const sidecarConfig = appConfig.cliproxySidecar
  assertCpaManagementRuntimeConfigured(sidecarConfig)
  assertEnabledSupplierManagementSmokeEnv(env)

  const pool = createDatabasePool(appConfig.databaseUrl)
  const connector = createCLIProxySidecarConnector({ config: sidecarConfig })

  try {
    return await withDatabaseClient(pool, async (client) => {
      const service = createSupplierService({
        repository: createSupplierRepository(client),
        connector,
        authorizationUrlPolicy: createAuthorizationUrlPolicyFromConfig(sidecarConfig),
      })

      return await runSupplierManagementSmoke({ env, service })
    })
  } finally {
    await pool.end()
  }
}

function collectSensitiveValues(env: SupplierManagementSmokeEnv): string[] {
  return [
    env.supplierUserId,
    env.connectorSessionRef,
    env.supplierAccountId,
    process.env.CPA_ROUTER_INTERNAL_BEARER_TOKEN ?? '',
    process.env.CLIPROXY_SIDECAR_BEARER_TOKEN ?? '',
  ].filter((value) => value.length > 0)
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const env = readSupplierManagementSmokeEnv()

  if (!env.isEnabled) {
    process.stdout.write(`${serializeSmokeResult(Object.freeze({ status: 'skipped' as const, reason: SKIP_REASON }))}\n`)
    return
  }

  const result = await runSmokeWithAppConfig(env, loadConfig())
  process.stdout.write(`${serializeSmokeResult(result)}\n`)
}

if (process.argv[1]?.endsWith('cpa-router-supplier-management-smoke.ts')) {
  main().catch((error: unknown) => {
    let env: SupplierManagementSmokeEnv
    try {
      env = readSupplierManagementSmokeEnv()
    } catch {
      env = Object.freeze({
        isEnabled: true,
        phase: null,
        provider: 'openai' as const,
        supplierUserId: process.env[SUPPLIER_USER_ID_ENV_NAME] ?? '',
        connectorSessionRef: process.env[CONNECTOR_SESSION_REF_ENV_NAME] ?? '',
        supplierAccountId: process.env[SUPPLIER_ACCOUNT_ID_ENV_NAME] ?? '',
      })
    }

    console.error(sanitizeSmokeError(error, collectSensitiveValues(env)).message)
    process.exit(1)
  })
}
