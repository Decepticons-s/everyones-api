import { describe, expect, test } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

type SmokeEnv = Readonly<{
  isExplicitlyEnabled: boolean
  isCompleteAuthReady: boolean
  isStreamExplicitlyEnabled: boolean
  baseUrl: string
  supplierAccountId: string
  connectorAccountRef: string
  supplierUserId: string
  completeConnectorSessionRef: string
  streamModel: string
  provider: 'openai'
  bearerToken: string
}>

type LoopbackUrl = Readonly<{
  protocol: 'http:' | 'https:'
  hostname: string
}>

const HEALTH_STATES = Object.freeze(['unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown'] as const)
const LOOPBACK_HOSTNAMES = Object.freeze(['localhost', '127.0.0.1', '[::1]', '::1'])
const MAX_STREAM_EVENTS = 64
const MAX_STREAM_COLLECTION_MS = 15_000

function readSmokeEnv(): SmokeEnv {
  const isExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_SMOKE === '1'
  const isCompleteAuthReady = process.env.CLIPROXY_SIDECAR_COMPLETE_SMOKE_AUTH_READY === '1'
  const isStreamExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_STREAM_SMOKE === '1'
  const rawProvider = (process.env.CLIPROXY_SIDECAR_PROVIDER ?? '').trim()
  const isValidProvider = rawProvider === '' || rawProvider === 'openai'

  if (isExplicitlyEnabled && !isValidProvider) {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }

  return Object.freeze({
    isExplicitlyEnabled,
    isCompleteAuthReady,
    isStreamExplicitlyEnabled,
    baseUrl: (process.env.CLIPROXY_SIDECAR_BASE_URL ?? '').trim(),
    supplierAccountId: (process.env.CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID ?? '').trim(),
    connectorAccountRef: (process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF ?? '').trim(),
    supplierUserId: (process.env.CLIPROXY_SIDECAR_SUPPLIER_USER_ID ?? '').trim(),
    completeConnectorSessionRef: (process.env.CLIPROXY_SIDECAR_COMPLETE_CONNECTOR_SESSION_REF ?? '').trim(),
    streamModel: (process.env.CLIPROXY_SIDECAR_STREAM_MODEL ?? '').trim(),
    provider: 'openai',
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

function assertEnabledStartSmokeEnvIsComplete(env: SmokeEnv): void {
  if (!env.isExplicitlyEnabled) {
    return
  }

  if (!env.baseUrl || !env.supplierUserId || env.provider !== 'openai') {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }
}

function shouldRunCompleteSmoke(env: SmokeEnv): boolean {
  return env.isExplicitlyEnabled && env.isCompleteAuthReady
}

function assertEnabledCompleteSmokeEnvIsComplete(env: SmokeEnv): void {
  if (!shouldRunCompleteSmoke(env)) {
    return
  }

  if (!env.baseUrl || !env.supplierUserId || !env.completeConnectorSessionRef || env.provider !== 'openai') {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }
}

function shouldRunStreamingSmoke(env: SmokeEnv): boolean {
  return env.isExplicitlyEnabled && env.isStreamExplicitlyEnabled
}

function assertEnabledStreamingSmokeEnvIsComplete(env: SmokeEnv): void {
  if (!shouldRunStreamingSmoke(env)) {
    return
  }

  if (!env.baseUrl || !env.supplierAccountId || !env.connectorAccountRef || !env.streamModel || env.provider !== 'openai') {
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
  const hasUserInfo = url.username.length > 0 || url.password.length > 0
  if (!isAllowedProtocol || !isLoopbackHost || hasUserInfo) {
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

function sanitizeAuthorizedStartResultForPatternScan(serialized: string): string {
  return serialized.replaceAll('"authorizationUrl":', '"allowedStartUrl":')
}

function assertNoSensitivePattern(serialized: string): void {
  const normalizedSerialized = sanitizeAuthorizedStartResultForPatternScan(serialized)
  const sensitivePattern = /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/i
  if (sensitivePattern.test(normalizedSerialized)) {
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
  const exactValueRedacted = nonEmptySensitiveValues.reduce((message, sensitiveValue) => {
    const pattern = new RegExp(escapeForRegExp(sensitiveValue), 'g')
    return message.replace(pattern, '[REDACTED]')
  }, rawMessage)

  const tokenLikePattern = /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/gi
  const kmsUriPattern = /kms:\/\/[^\s"'`]+/gi

  const sanitizedMessage = exactValueRedacted
    .replace(tokenLikePattern, '[REDACTED]')
    .replace(kmsUriPattern, '[REDACTED]')

  return new Error(sanitizedMessage)
}

function assertSanitizedErrorHasNoSensitivePatterns(error: Error): void {
  const message = error.message
  const hasSensitiveAuthPattern =
    /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/i.test(message)
  const hasKmsUriPattern = /kms:\/\//i.test(message)

  if (hasSensitiveAuthPattern || hasKmsUriPattern) {
    throw new Error('Sanitized error still leaked sensitive patterns.')
  }
}

describe('CLIProxy sidecar real smoke', () => {
  test('shouldRunSmoke returns false when smoke is disabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: false,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(shouldRunSmoke(env)).toBe(false)
  })

  test('fails fast when smoke is enabled but required env is incomplete', () => {

    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: '',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(() => assertEnabledSmokeEnvIsComplete(env)).toThrowError(
      'Smoke test is enabled but required configuration is missing.'
    )
  })

  test('fails loopback preflight for non-loopback base URL when smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'https://example.com:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    assertEnabledSmokeEnvIsComplete(env)
    expect(() => parseAndAssertLoopbackBaseUrl(env.baseUrl)).toThrowError(
      'Smoke test base URL must be loopback-only.'
    )
  })

  test('fails loopback preflight when base URL contains userinfo', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://user:pass@127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    assertEnabledSmokeEnvIsComplete(env)
    expect(() => parseAndAssertLoopbackBaseUrl(env.baseUrl)).toThrowError(
      'Smoke test base URL must be loopback-only.'
    )
  })

  test('fails fast for enabled start smoke when supplier user id is missing', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: '',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(() => assertEnabledStartSmokeEnvIsComplete(env)).toThrowError(
      'Smoke test is enabled but required configuration is missing.'
    )
  })

  test('shouldRunCompleteSmoke returns false by default even when overall smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: 'connector-session-guard',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(shouldRunCompleteSmoke(env)).toBe(false)
  })

  test('fails fast when complete smoke gate is enabled but session ref is missing', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: true,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(() => assertEnabledCompleteSmokeEnvIsComplete(env)).toThrowError(
      'Smoke test is enabled but required configuration is missing.'
    )
  })

  test('shouldRunStreamingSmoke returns false by default when overall smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(shouldRunStreamingSmoke(env)).toBe(false)
  })

  test('fails fast when stream smoke gate is enabled but model is missing', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: true,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: '',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(() => assertEnabledStreamingSmokeEnvIsComplete(env)).toThrowError(
      'Smoke test is enabled but required configuration is missing.'
    )
  })

  test('sanitizeUnknownError redacts exact known values and token-like kms patterns', () => {
    const rawError = new Error(
      'connector failed with bearer token=abc123, authorization header present, and kms://project/key/1 reference'
    )

    const sanitized = sanitizeUnknownError(rawError, ['abc123'])

    expect(sanitized.message).toContain('[REDACTED]')
    expect(() => assertSanitizedErrorHasNoSensitivePatterns(sanitized)).not.toThrow()
  })

  test('startConnection real smoke is skipped by default and validates sanitized started result when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunSmoke(env)) {
      return
    }

    assertEnabledStartSmokeEnvIsComplete(env)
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

    let connectorSessionRef = ''

    try {
      const result = await connector.startConnection({
        supplierUserId: env.supplierUserId,
        provider: env.provider,
      })

      expect(result.status).toBe('started')
      if (result.status !== 'started') {
        throw new Error('Expected started start connection result in smoke test')
      }

      expect(result.connectorType).toBe('cliproxy_sidecar')
      expect(result.provider).toBe(env.provider)
      expect(typeof result.authorizationUrl).toBe('string')
      expect(result.authorizationUrl.trim().length).toBeGreaterThan(0)
      expect(() => new URL(result.authorizationUrl)).not.toThrow()
      expect(typeof result.connectorSessionRef).toBe('string')
      expect(result.connectorSessionRef.trim().length).toBeGreaterThan(0)
      connectorSessionRef = result.connectorSessionRef
      expect(Number.isNaN(Date.parse(result.expiresAt))).toBe(false)

      const serialized = JSON.stringify(result)
      assertNoSensitiveValue(serialized, 'bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'supplier user identifier', env.supplierUserId)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [env.bearerToken, env.supplierUserId, connectorSessionRef])
    }
  })

  test('completeConnection real smoke is skipped by default and validates sanitized connected result when auth-ready', async () => {
    const env = readSmokeEnv()

    if (!shouldRunCompleteSmoke(env)) {
      return
    }

    assertEnabledCompleteSmokeEnvIsComplete(env)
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

    let knownConnectorAccountRef = ''
    let knownEncryptedCredentialRef = ''

    try {
      const result = await connector.completeConnection({
        supplierUserId: env.supplierUserId,
        provider: env.provider,
        connectorSessionRef: env.completeConnectorSessionRef,
      })

      expect(result.status).toBe('connected')
      if (result.status !== 'connected') {
        throw new Error('Expected connected complete connection result in smoke test')
      }

      expect(result.provider).toBe(env.provider)
      expect(result.connectorType).toBe('cliproxy_sidecar')
      expect(typeof result.connectorAccountRef).toBe('string')
      expect(result.connectorAccountRef.trim().length).toBeGreaterThan(0)
      knownConnectorAccountRef = result.connectorAccountRef
      expect(typeof result.encryptedCredentialRef).toBe('string')
      expect(result.encryptedCredentialRef.trim().length).toBeGreaterThan(0)
      knownEncryptedCredentialRef = result.encryptedCredentialRef
      expect(typeof result.accountLabel).toBe('string')
      expect(result.accountLabel.trim().length).toBeGreaterThan(0)
      expect(Number.isNaN(Date.parse(result.connectedAt))).toBe(false)

      const serialized = JSON.stringify(result)
      assertNoSensitiveValue(serialized, 'bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'supplier user identifier', env.supplierUserId)
      assertNoSensitiveValue(serialized, 'connector session reference', env.completeConnectorSessionRef)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        env.bearerToken,
        env.supplierUserId,
        env.completeConnectorSessionRef,
        knownConnectorAccountRef,
        knownEncryptedCredentialRef,
      ])
    }
  })

  test('executeStreamingRequest real smoke is skipped by default and validates sanitized stream events when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunStreamingSmoke(env)) {
      return
    }

    assertEnabledStreamingSmokeEnvIsComplete(env)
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
      const streamEvents: ConnectorStreamEvent[] = []
      let eventCount = 0
      const streamStartedAt = Date.now()

      const collectStreamEvents = async (): Promise<void> => {
        for await (const event of connector.executeStreamingRequest({
          supplierAccountId: env.supplierAccountId,
          connectorAccountRef: env.connectorAccountRef,
          provider: env.provider,
          model: env.streamModel,
          messages: Object.freeze([
            Object.freeze({ role: 'user' as const, content: 'Reply with a short greeting.' }),
          ]),
          stream: true,
        })) {
          eventCount += 1
          if (eventCount > MAX_STREAM_EVENTS) {
            throw new Error('Smoke stream produced too many events.')
          }

          if (Date.now() - streamStartedAt > MAX_STREAM_COLLECTION_MS) {
            throw new Error('Smoke stream collection exceeded time guard.')
          }

          streamEvents.push(event)
        }
      }

      await new Promise<void>((resolve, reject) => {
        const timeoutHandle = setTimeout(() => {
          reject(new Error('Smoke stream collection timed out.'))
        }, MAX_STREAM_COLLECTION_MS)

        collectStreamEvents()
          .then(() => resolve())
          .catch((error: unknown) => reject(error))
          .finally(() => clearTimeout(timeoutHandle))
      })

      expect(streamEvents.length).toBeGreaterThan(0)

      let hasCompletedEvent = false
      let hasSuccessSignal = false

      for (const event of streamEvents) {
        const serialized = JSON.stringify(event)
        assertNoSensitiveValue(serialized, 'bearer token', env.bearerToken)
        assertNoSensitiveValue(serialized, 'supplier account identifier', env.supplierAccountId)
        assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
        assertNoSensitivePattern(serialized)
        assertNoKmsUri(serialized)

        expect(Number.isNaN(Date.parse(event.occurredAt))).toBe(false)

        switch (event.type) {
          case 'first_token': {
            hasSuccessSignal = true
            expect(event.upstreamRequestId.trim().length).toBeGreaterThan(0)
            break
          }
          case 'chunk': {
            hasSuccessSignal = true
            expect(typeof event.delta).toBe('string')
            break
          }
          case 'usage_received': {
            expect(Number.isInteger(event.usage.inputTokens)).toBe(true)
            expect(event.usage.inputTokens).toBeGreaterThanOrEqual(0)
            expect(Number.isInteger(event.usage.outputTokens)).toBe(true)
            expect(event.usage.outputTokens).toBeGreaterThanOrEqual(0)
            expect(Number.isInteger(event.usage.billableUnits)).toBe(true)
            expect(event.usage.billableUnits).toBeGreaterThanOrEqual(0)
            break
          }
          case 'completed': {
            hasCompletedEvent = true
            break
          }
          case 'upstream_failed': {
            expect(event.safeMessage.trim().length).toBeGreaterThan(0)
            assertNoSensitiveValue(event.safeMessage, 'bearer token', env.bearerToken)
            assertNoSensitiveValue(event.safeMessage, 'supplier account identifier', env.supplierAccountId)
            assertNoSensitiveValue(event.safeMessage, 'connector account reference', env.connectorAccountRef)
            assertNoSensitivePattern(event.safeMessage)
            assertNoKmsUri(event.safeMessage)
            throw new Error('Smoke stream received upstream failure event.')
          }
          default: {
            const exhaustiveCheck: never = event
            void exhaustiveCheck
            throw new Error('Unexpected stream event type in smoke stream.')
          }
        }
      }

      expect(hasCompletedEvent).toBe(true)
      expect(hasSuccessSignal).toBe(true)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [env.bearerToken, env.supplierAccountId, env.connectorAccountRef])
    }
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
