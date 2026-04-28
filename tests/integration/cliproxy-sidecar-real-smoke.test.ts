import { describe, expect, test } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'

type SmokeEnv = Readonly<{
  isExplicitlyEnabled: boolean
  baseUrl: string
  supplierAccountId: string
  connectorAccountRef: string
  bearerToken: string
}>

type LoopbackUrl = Readonly<{
  protocol: 'http:' | 'https:'
  hostname: string
}>

const HEALTH_STATES = Object.freeze(['unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown'] as const)
const LOOPBACK_HOSTNAMES = Object.freeze(['localhost', '127.0.0.1', '[::1]', '::1'])

function readSmokeEnv(): SmokeEnv {
  return Object.freeze({
    isExplicitlyEnabled: process.env.CLIPROXY_SIDECAR_SMOKE === '1',
    baseUrl: (process.env.CLIPROXY_SIDECAR_BASE_URL ?? '').trim(),
    supplierAccountId: (process.env.CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID ?? '').trim(),
    connectorAccountRef: (process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF ?? '').trim(),
    bearerToken: (process.env.CLIPROXY_SIDECAR_BEARER_TOKEN ?? '').trim(),
  })
}

function shouldRunSmoke(env: SmokeEnv): boolean {
  return env.isExplicitlyEnabled
}

function assertEnabledSmokeEnvIsComplete(env: SmokeEnv): void {
  if (!env.isExplicitlyEnabled) {
    return
  }

  if (!env.baseUrl || !env.supplierAccountId || !env.connectorAccountRef) {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }
}

function parseAndAssertLoopbackBaseUrl(baseUrl: string): LoopbackUrl {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    throw new Error('Smoke test base URL must be loopback-only.')
  }

  const protocol = url.protocol
  const isAllowedProtocol = protocol === 'http:' || protocol === 'https:'
  const isLoopbackHost = LOOPBACK_HOSTNAMES.includes(url.hostname)
  if (!isAllowedProtocol || !isLoopbackHost) {
    throw new Error('Smoke test base URL must be loopback-only.')
  }

  return Object.freeze({
    protocol,
    hostname: url.hostname,
  })
}

function assertNoSensitiveValue(serialized: string, category: string, candidate: string): void {
  if (!candidate) {
    return
  }

  if (serialized.includes(candidate)) {
    throw new Error(`Smoke result leaked sensitive ${category}.`)
  }
}

function assertNoSensitivePattern(serialized: string): void {
  const sensitivePattern = /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/i
  if (sensitivePattern.test(serialized)) {
    throw new Error('Smoke result leaked sensitive token-like fields.')
  }
}

function assertNoKmsUri(serialized: string): void {
  if (serialized.includes('kms://')) {
    throw new Error('Smoke result leaked kms URI.')
  }
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sanitizeUnknownError(error: unknown, sensitiveValues: ReadonlyArray<string>): Error {
  const nonEmptySensitiveValues = sensitiveValues.filter((value) => value.length > 0)

  const rawMessage = error instanceof Error ? error.message : String(error)
  const sanitizedMessage = nonEmptySensitiveValues.reduce((message, sensitiveValue) => {
    const pattern = new RegExp(escapeForRegExp(sensitiveValue), 'g')
    return message.replace(pattern, '[REDACTED]')
  }, rawMessage)

  return new Error(sanitizedMessage)
}

describe('CLIProxy sidecar real smoke', () => {
  test('shouldRunSmoke returns false when smoke is disabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      bearerToken: '',
    })

    expect(shouldRunSmoke(env)).toBe(false)
  })

  test('fails fast when smoke is enabled but required env is incomplete', () => {

    const env = Object.freeze({
      isExplicitlyEnabled: true,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: '',
      connectorAccountRef: 'connector-account-guard',
      bearerToken: '',
    })

    expect(() => assertEnabledSmokeEnvIsComplete(env)).toThrowError(
      'Smoke test is enabled but required configuration is missing.'
    )
  })

  test('fails loopback preflight for non-loopback base URL when smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      baseUrl: 'https://example.com:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      bearerToken: '',
    })

    assertEnabledSmokeEnvIsComplete(env)
    expect(() => parseAndAssertLoopbackBaseUrl(env.baseUrl)).toThrowError(
      'Smoke test base URL must be loopback-only.'
    )
  })

  test('refreshHealth real smoke is skipped by default and validates sanitized checked result when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunSmoke(env)) {
      return
    }

    assertEnabledSmokeEnvIsComplete(env)
    const loopback = parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: env.baseUrl,
        timeoutMs: 5000,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: loopback.protocol, hostname: loopback.hostname, pathPrefix: '/' }),
        ]),
        ...(env.bearerToken ? { bearerToken: env.bearerToken } : {}),
      }),
    })

    try {
      const result = await connector.refreshHealth({
        supplierAccountId: env.supplierAccountId,
        provider: 'openai',
        connectorAccountRef: env.connectorAccountRef,
      })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result in smoke test')
      }

      expect(HEALTH_STATES).toContain(result.healthState)

      expect(Array.isArray(result.supportedModels)).toBe(true)
      expect(Object.isFrozen(result.supportedModels)).toBe(true)
      for (const model of result.supportedModels) {
        expect(typeof model).toBe('string')
        expect(model.trim().length).toBeGreaterThan(0)
      }

      expect(Number.isNaN(Date.parse(result.checkedAt))).toBe(false)

      const serialized = JSON.stringify(result)
      assertNoSensitiveValue(serialized, 'bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'supplier account identifier', env.supplierAccountId)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [env.bearerToken, env.supplierAccountId, env.connectorAccountRef])
    }
  })
})
