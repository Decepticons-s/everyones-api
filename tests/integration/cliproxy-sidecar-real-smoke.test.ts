import { randomUUID } from 'node:crypto'

import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

import { POST as POST_DEV_BUYER_BOOTSTRAP } from '../../app/api/auth/dev-buyer-bootstrap/route'
import {
  POST as POST_V1_CHAT_COMPLETIONS,
  resetV1ChatCompletionsRouteRateLimiterForTests,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsGatewayHandlerForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
} from '../../app/api/v1/chat/completions/route'
import { GET as GET_READY } from '../../app/api/ready/route'
import {
  GET as GET_V1_MODELS,
  resetApiV1ModelsRouteRateLimiterForTests,
  setApiV1ModelsSuccessObserverForTests,
} from '../../app/api/v1/models/route'

type SmokeEnv = Readonly<{
  isExplicitlyEnabled: boolean
  isCompleteAuthReady: boolean
  isStreamExplicitlyEnabled: boolean
  isPublicGatewayExplicitlyEnabled: boolean
  isPublicGatewayStreamExplicitlyEnabled: boolean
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
  port?: string
}>

type DevBuyerBootstrapSuccessBody = Readonly<{
  buyerApiKey: string
  model: string
}>

type NonStreamOpenAiLikeCompletionBody = Readonly<{
  choices: readonly [
    Readonly<{
      message: Readonly<{
        content: string
      }>
    }>,
  ]
}>

type OpenAiLikeModel = Readonly<{
  id: string
  object: 'model'
}>

type OpenAiLikeModelsListBody = Readonly<{
  object: 'list'
  data: readonly OpenAiLikeModel[]
}>

type PublicGatewaySmokeProcessEnvSnapshot = Readonly<{
  devBootstrapEnabled: string | undefined
  devBootstrapToken: string | undefined
  nodeEnv: string | undefined
  connectorAccountRef: string | undefined
  streamModel: string | undefined
}>
const HEALTH_STATES = Object.freeze(['unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown'] as const)
const LOOPBACK_HOSTNAMES = Object.freeze(['localhost', '127.0.0.1', '[::1]', '::1'])
const MAX_STREAM_EVENTS = 64
const MAX_STREAM_COLLECTION_MS = 15_000

function readSmokeEnv(): SmokeEnv {
  const isExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_SMOKE === '1'
  const isCompleteAuthReady = process.env.CLIPROXY_SIDECAR_COMPLETE_SMOKE_AUTH_READY === '1'
  const isStreamExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_STREAM_SMOKE === '1'
  const isPublicGatewayExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_PUBLIC_GATEWAY_SMOKE === '1'
  const isPublicGatewayStreamExplicitlyEnabled = process.env.CLIPROXY_SIDECAR_PUBLIC_GATEWAY_STREAM_SMOKE === '1'
  const rawProvider = (process.env.CLIPROXY_SIDECAR_PROVIDER ?? '').trim()
  const isValidProvider = rawProvider === '' || rawProvider === 'openai'

  if (isExplicitlyEnabled && !isValidProvider) {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }

  return Object.freeze({
    isExplicitlyEnabled,
    isCompleteAuthReady,
    isStreamExplicitlyEnabled,
    isPublicGatewayExplicitlyEnabled,
    isPublicGatewayStreamExplicitlyEnabled,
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

function shouldRunPublicGatewaySmoke(env: SmokeEnv): boolean {
  return env.isExplicitlyEnabled && env.isPublicGatewayExplicitlyEnabled
}

function assertEnabledPublicGatewaySmokeEnvIsComplete(env: SmokeEnv): void {
  if (!shouldRunPublicGatewaySmoke(env)) {
    return
  }

  const hasRequiredAppRouteConfig =
    (process.env.DATABASE_URL ?? '').trim().length > 0
    && (process.env.REDIS_URL ?? '').trim().length > 0
    && (process.env.AUTH_SESSION_SECRET ?? '').trim().length >= 32

  if (!env.baseUrl || !env.connectorAccountRef || !env.streamModel || env.provider !== 'openai' || !hasRequiredAppRouteConfig) {
    throw new Error('Smoke test is enabled but required configuration is missing.')
  }
}

function shouldRunPublicGatewayStreamingSmoke(env: SmokeEnv): boolean {
  return shouldRunPublicGatewaySmoke(env) && env.isPublicGatewayStreamExplicitlyEnabled
}

function assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(env: SmokeEnv): void {
  if (!shouldRunPublicGatewayStreamingSmoke(env)) {
    return
  }

  assertEnabledPublicGatewaySmokeEnvIsComplete(env)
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
    ...(url.port ? { port: url.port } : {}),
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDevBuyerBootstrapSuccessBody(value: unknown): value is DevBuyerBootstrapSuccessBody {
  if (!isPlainObject(value)) {
    return false
  }

  return typeof value.buyerApiKey === 'string' && value.buyerApiKey.trim().length > 0 && typeof value.model === 'string'
}

function isNonStreamOpenAiLikeCompletionBody(value: unknown): value is NonStreamOpenAiLikeCompletionBody {
  if (!isPlainObject(value) || !Array.isArray(value.choices) || value.choices.length !== 1) {
    return false
  }

  const choice = value.choices[0]
  if (!isPlainObject(choice) || !isPlainObject(choice.message)) {
    return false
  }

  return typeof choice.message.content === 'string'
}

function isOpenAiLikeModelsListBody(value: unknown): value is OpenAiLikeModelsListBody {
  if (!isPlainObject(value) || value.object !== 'list' || !Array.isArray(value.data)) {
    return false
  }

  for (const candidateModel of value.data) {
    if (!isPlainObject(candidateModel)) {
      return false
    }

    if (candidateModel.object !== 'model') {
      return false
    }

    if (typeof candidateModel.id !== 'string' || candidateModel.id.trim().length === 0) {
      return false
    }
  }

  return true
}

function snapshotPublicGatewaySmokeProcessEnv(): PublicGatewaySmokeProcessEnvSnapshot {
  return Object.freeze({
    devBootstrapEnabled: process.env.DEV_BUYER_BOOTSTRAP_ENABLED,
    devBootstrapToken: process.env.DEV_BUYER_BOOTSTRAP_TOKEN,
    nodeEnv: process.env.NODE_ENV,
    connectorAccountRef: process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF,
    streamModel: process.env.CLIPROXY_SIDECAR_STREAM_MODEL,
  })
}

function applyPublicGatewaySmokeProcessEnv(
  connectorAccountRef: string,
  streamModel: string,
  bootstrapToken: string,
): void {
  Object.assign(process.env, Object.freeze({ NODE_ENV: 'test' }))
  process.env.DEV_BUYER_BOOTSTRAP_ENABLED = 'true'
  process.env.DEV_BUYER_BOOTSTRAP_TOKEN = bootstrapToken
  process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF = connectorAccountRef
  process.env.CLIPROXY_SIDECAR_STREAM_MODEL = streamModel
}

function restorePublicGatewaySmokeProcessEnv(snapshot: PublicGatewaySmokeProcessEnvSnapshot): void {
  if (snapshot.devBootstrapEnabled === undefined) {
    delete process.env.DEV_BUYER_BOOTSTRAP_ENABLED
  } else {
    process.env.DEV_BUYER_BOOTSTRAP_ENABLED = snapshot.devBootstrapEnabled
  }

  if (snapshot.devBootstrapToken === undefined) {
    delete process.env.DEV_BUYER_BOOTSTRAP_TOKEN
  } else {
    process.env.DEV_BUYER_BOOTSTRAP_TOKEN = snapshot.devBootstrapToken
  }

  if (snapshot.nodeEnv === undefined) {
    Reflect.deleteProperty(process.env, 'NODE_ENV')
  } else {
    Object.assign(process.env, Object.freeze({ NODE_ENV: snapshot.nodeEnv }))
  }

  if (snapshot.connectorAccountRef === undefined) {
    delete process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF
  } else {
    process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF = snapshot.connectorAccountRef
  }

  if (snapshot.streamModel === undefined) {
    delete process.env.CLIPROXY_SIDECAR_STREAM_MODEL
  } else {
    process.env.CLIPROXY_SIDECAR_STREAM_MODEL = snapshot.streamModel
  }
}

describe.sequential('CLIProxy sidecar real smoke', () => {
  beforeEach(() => {
    resetV1ChatCompletionsRouteRateLimiterForTests()
    resetV1ChatCompletionsRouteStateForTests()
  })

  afterEach(() => {
    resetV1ChatCompletionsRouteRateLimiterForTests()
    resetV1ChatCompletionsRouteStateForTests()
  })

  test('shouldRunSmoke returns false when smoke is disabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: false,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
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

  test('shouldRunPublicGatewaySmoke returns false by default when overall smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      isPublicGatewayExplicitlyEnabled: false,
      isPublicGatewayStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: 'gpt-4.1-mini',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(shouldRunPublicGatewaySmoke(env)).toBe(false)
  })

  test('shouldRunPublicGatewayStreamingSmoke returns false by default when public gateway smoke is enabled', () => {
    const env = Object.freeze({
      isExplicitlyEnabled: true,
      isCompleteAuthReady: false,
      isStreamExplicitlyEnabled: false,
      isPublicGatewayExplicitlyEnabled: true,
      isPublicGatewayStreamExplicitlyEnabled: false,
      baseUrl: 'http://127.0.0.1:4010',
      supplierAccountId: 'supplier-account-guard',
      connectorAccountRef: 'connector-account-guard',
      supplierUserId: 'supplier-user-guard',
      completeConnectorSessionRef: '',
      streamModel: 'gpt-4.1-mini',
      provider: 'openai' as const,
      bearerToken: '',
    })

    expect(shouldRunPublicGatewayStreamingSmoke(env)).toBe(false)
  })

  test('fails fast when public gateway smoke gate is enabled but app config env is missing', () => {
    const originalDatabaseUrl = process.env.DATABASE_URL
    const originalRedisUrl = process.env.REDIS_URL
    const originalAuthSessionSecret = process.env.AUTH_SESSION_SECRET

    process.env.DATABASE_URL = ''
    process.env.REDIS_URL = ''
    process.env.AUTH_SESSION_SECRET = ''

    try {
      const env = Object.freeze({
        isExplicitlyEnabled: true,
        isCompleteAuthReady: false,
        isStreamExplicitlyEnabled: false,
        isPublicGatewayExplicitlyEnabled: true,
        isPublicGatewayStreamExplicitlyEnabled: false,
        baseUrl: 'http://127.0.0.1:4010',
        supplierAccountId: 'supplier-account-guard',
        connectorAccountRef: 'connector-account-guard',
        supplierUserId: 'supplier-user-guard',
        completeConnectorSessionRef: '',
        streamModel: 'gpt-4.1-mini',
        provider: 'openai' as const,
        bearerToken: '',
      })

      expect(() => assertEnabledPublicGatewaySmokeEnvIsComplete(env)).toThrowError(
        'Smoke test is enabled but required configuration is missing.'
      )
    } finally {
      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl
      }

      if (originalRedisUrl === undefined) {
        delete process.env.REDIS_URL
      } else {
        process.env.REDIS_URL = originalRedisUrl
      }

      if (originalAuthSessionSecret === undefined) {
        delete process.env.AUTH_SESSION_SECRET
      } else {
        process.env.AUTH_SESSION_SECRET = originalAuthSessionSecret
      }
    }
  })

  test('operator readiness real smoke is skipped by default and validates high-level /api/ready response when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    try {
      const response = await GET_READY()
      expect([200, 503]).toContain(response.status)

      const body = await response.json()
      const serialized = JSON.stringify(body)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(isPlainObject(body)).toBe(true)
      if (!isPlainObject(body)) {
        throw new Error('Expected object readiness response in operator readiness smoke test')
      }

      expect(body).toEqual({ status: expect.stringMatching(/^(ready|degraded)$/) })
      expect(serialized).not.toMatch(/supplierConnector|sidecar|dependencies|database|redis|diagnostics|requestId/i)
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [env.connectorAccountRef, env.bearerToken, env.baseUrl])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    }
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
          Object.freeze({ protocol: loopback.protocol, hostname: loopback.hostname, ...(loopback.port ? { port: loopback.port } : {}), pathPrefix: '/' }),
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
          Object.freeze({ protocol: loopback.protocol, hostname: loopback.hostname, ...(loopback.port ? { port: loopback.port } : {}), pathPrefix: '/' }),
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
          Object.freeze({ protocol: loopback.protocol, hostname: loopback.hostname, ...(loopback.port ? { port: loopback.port } : {}), pathPrefix: '/' }),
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
          authId: env.connectorAccountRef,
          executionSessionId: randomUUID(),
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
          case 'tool_call_delta': {
            hasSuccessSignal = true
            expect(Number.isInteger(event.toolCallDelta.index)).toBe(true)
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
          Object.freeze({ protocol: loopback.protocol, hostname: loopback.hostname, ...(loopback.port ? { port: loopback.port } : {}), pathPrefix: '/' }),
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

  test('public gateway real smoke is skipped by default and validates bootstrap-to-chat flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: `Bearer ${buyerApiKey}`,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)

      const chatBody = await chatResponse.json()
      expect(isNonStreamOpenAiLikeCompletionBody(chatBody)).toBe(true)
      if (!isNonStreamOpenAiLikeCompletionBody(chatBody)) {
        throw new Error('Expected OpenAI-compatible non-stream chat completion response in public gateway smoke test')
      }

      expect(chatBody.choices[0].message.content.trim().length).toBeGreaterThan(0)

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'bearer token', `Bearer ${buyerApiKey}`)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat supplier route resolver failure real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const resolverSentinel = `resolver-sentinel-${randomUUID()}`

    let buyerApiKey = ''
    let resolverInvocationCount = 0

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway resolver failure smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsSupplierRouteResolverForTests(async () => {
        resolverInvocationCount += 1
        throw new Error(resolverSentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(503)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()
      expect(chatResponse.headers.get('content-type')?.toLowerCase().includes('text/event-stream')).toBe(false)

      const chatBody = await chatResponse.json()
      expect(chatBody).toStrictEqual(
        Object.freeze({
          success: false,
          data: null,
          error: 'upstream_unavailable',
        }),
      )
      expect(resolverInvocationCount).toBe(1)

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'resolver sentinel', resolverSentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        `Bearer ${buyerApiKey}`,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        resolverSentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      expect(sanitizedError.message.includes(resolverSentinel)).toBe(false)
      throw sanitizedError
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming supplier route resolver failure real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const resolverSentinel = `streaming-resolver-sentinel-${randomUUID()}`
    const gatewaySentinel = `streaming-gateway-sentinel-${randomUUID()}`

    let buyerApiKey = ''
    let resolverInvocationCount = 0
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming resolver failure smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsSupplierRouteResolverForTests(async () => {
        resolverInvocationCount += 1
        throw new Error(resolverSentinel)
      })

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(gatewaySentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(503)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType.toLowerCase()).toContain('application/json')
      expect(contentType.toLowerCase().includes('text/event-stream')).toBe(false)

      const responseText = await chatResponse.text()
      expect(responseText.includes('data:')).toBe(false)
      expect(responseText.includes('[DONE]')).toBe(false)

      const chatBody = JSON.parse(responseText) as unknown
      expect(chatBody).toStrictEqual(
        Object.freeze({
          success: false,
          data: null,
          error: 'upstream_unavailable',
        }),
      )
      expect(resolverInvocationCount).toBe(1)
      expect(gatewayInvocationCount).toBe(0)

      assertNoSensitiveValue(responseText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(responseText, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(responseText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(responseText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(responseText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(responseText, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(responseText, 'resolver sentinel', resolverSentinel)
      assertNoSensitiveValue(responseText, 'gateway sentinel', gatewaySentinel)
      assertNoSensitivePattern(responseText)
      assertNoKmsUri(responseText)
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        `Bearer ${buyerApiKey}`,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        resolverSentinel,
        gatewaySentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      expect(sanitizedError.message.includes(resolverSentinel)).toBe(false)
      expect(sanitizedError.message.includes(gatewaySentinel)).toBe(false)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat lowercase bearer real smoke is skipped by default and validates bootstrap-to-chat flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway lowercase bearer chat smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const lowercaseAuthorizationHeader = `bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: lowercaseAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const chatBody = await chatResponse.json()
      expect(isNonStreamOpenAiLikeCompletionBody(chatBody)).toBe(true)
      if (!isNonStreamOpenAiLikeCompletionBody(chatBody)) {
        throw new Error('Expected OpenAI-compatible non-stream chat completion response in public gateway lowercase bearer chat smoke test')
      }

      expect(chatBody.choices[0].message.content.trim().length).toBeGreaterThan(0)

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'lowercase bearer token', lowercaseAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat uppercase bearer real smoke is skipped by default and validates bootstrap-to-chat flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway uppercase bearer chat smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const uppercaseAuthorizationHeader = `BEARER ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: uppercaseAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const chatBody = await chatResponse.json()
      expect(isNonStreamOpenAiLikeCompletionBody(chatBody)).toBe(true)
      if (!isNonStreamOpenAiLikeCompletionBody(chatBody)) {
        throw new Error('Expected OpenAI-compatible non-stream chat completion response in public gateway uppercase bearer chat smoke test')
      }

      expect(chatBody.choices[0].message.content.trim().length).toBeGreaterThan(0)

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'uppercase bearer token', uppercaseAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `BEARER ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat multi-space bearer real smoke is skipped by default and validates bootstrap-to-chat flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway multi-space bearer chat smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const multiSpaceAuthorizationHeader = `Bearer   ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: multiSpaceAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const chatBody = await chatResponse.json()
      expect(isNonStreamOpenAiLikeCompletionBody(chatBody)).toBe(true)
      if (!isNonStreamOpenAiLikeCompletionBody(chatBody)) {
        throw new Error('Expected OpenAI-compatible non-stream chat completion response in public gateway multi-space bearer chat smoke test')
      }

      expect(chatBody.choices[0].message.content.trim().length).toBeGreaterThan(0)

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'authorization header', multiSpaceAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer   ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models real smoke is skipped by default and validates bootstrap-to-models flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway models smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: `Bearer ${buyerApiKey}`,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(200)

      const modelsBody = await modelsResponse.json()
      expect(isOpenAiLikeModelsListBody(modelsBody)).toBe(true)
      if (!isOpenAiLikeModelsListBody(modelsBody)) {
        throw new Error('Expected OpenAI-compatible models list response in public gateway models smoke test')
      }

      expect(modelsBody.data.length).toBeGreaterThan(0)
      expect(modelsBody.data.some((candidateModel) => candidateModel.id === bootstrapBody.model)).toBe(true)

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'bearer token', `Bearer ${buyerApiKey}`)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models lowercase bearer real smoke is skipped by default and validates bootstrap-to-models flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway lowercase bearer models smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const lowercaseAuthorizationHeader = `bearer ${buyerApiKey}`
      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: lowercaseAuthorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(200)
      expect(modelsResponse.headers.get('www-authenticate')).toBeNull()

      const modelsBody = await modelsResponse.json()
      expect(isOpenAiLikeModelsListBody(modelsBody)).toBe(true)
      if (!isOpenAiLikeModelsListBody(modelsBody)) {
        throw new Error('Expected OpenAI-compatible models list response in public gateway lowercase bearer models smoke test')
      }

      expect(modelsBody.data.length).toBeGreaterThan(0)
      expect(modelsBody.data.some((candidateModel) => candidateModel.id === bootstrapBody.model)).toBe(true)

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'lowercase bearer token', lowercaseAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models uppercase bearer real smoke is skipped by default and validates bootstrap-to-models flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway uppercase bearer models smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const uppercaseAuthorizationHeader = `BEARER ${buyerApiKey}`
      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: uppercaseAuthorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(200)
      expect(modelsResponse.headers.get('www-authenticate')).toBeNull()

      const modelsBody = await modelsResponse.json()
      expect(isOpenAiLikeModelsListBody(modelsBody)).toBe(true)
      if (!isOpenAiLikeModelsListBody(modelsBody)) {
        throw new Error('Expected OpenAI-compatible models list response in public gateway uppercase bearer models smoke test')
      }

      expect(modelsBody.data.length).toBeGreaterThan(0)
      expect(modelsBody.data.some((candidateModel) => candidateModel.id === bootstrapBody.model)).toBe(true)

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'uppercase bearer token', uppercaseAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `BEARER ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models multi-space bearer real smoke is skipped by default and validates bootstrap-to-models flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway multi-space bearer models smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const multiSpaceAuthorizationHeader = `Bearer   ${buyerApiKey}`
      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: multiSpaceAuthorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(200)
      expect(modelsResponse.headers.get('www-authenticate')).toBeNull()

      const modelsBody = await modelsResponse.json()
      expect(isOpenAiLikeModelsListBody(modelsBody)).toBe(true)
      if (!isOpenAiLikeModelsListBody(modelsBody)) {
        throw new Error('Expected OpenAI-compatible models list response in public gateway multi-space bearer models smoke test')
      }

      expect(modelsBody.data.length).toBeGreaterThan(0)
      expect(modelsBody.data.some((candidateModel) => candidateModel.id === bootstrapBody.model)).toBe(true)

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'authorization header', multiSpaceAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer   ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models anonymous rate-limit exhaustion is isolated from valid bearer authenticated path when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()
    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway models anonymous partition smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const missingAuthorizationRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
      })

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const unauthorizedResponse = await GET_V1_MODELS(missingAuthorizationRequest)
        expect(unauthorizedResponse.status).toBe(401)
      }

      const anonymousRateLimitedResponse = await GET_V1_MODELS(missingAuthorizationRequest)
      expect(anonymousRateLimitedResponse.status).toBe(429)
      expect(anonymousRateLimitedResponse.headers.get('www-authenticate')).toBeNull()
      const anonymousRateLimitedContentType = anonymousRateLimitedResponse.headers.get('content-type') ?? ''
      expect(anonymousRateLimitedContentType).toContain('application/json')
      expect(anonymousRateLimitedContentType).not.toContain('text/event-stream')

      const anonymousRateLimitedBody = await anonymousRateLimitedResponse.json()
      expect(anonymousRateLimitedBody).toStrictEqual({ success: false, data: null, error: 'rate_limited' })

      const anonymousRateLimitedSerialized = JSON.stringify(anonymousRateLimitedBody)
      assertNoSensitiveValue(anonymousRateLimitedSerialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(anonymousRateLimitedSerialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(anonymousRateLimitedSerialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(anonymousRateLimitedSerialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(anonymousRateLimitedSerialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(anonymousRateLimitedSerialized)
      assertNoKmsUri(anonymousRateLimitedSerialized)

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const authenticatedRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: authorizationHeader,
        }),
      })

      const authenticatedResponse = await GET_V1_MODELS(authenticatedRequest)
      expect(authenticatedResponse.status).toBe(200)
      expect(authenticatedResponse.headers.get('www-authenticate')).toBeNull()

      const modelsBody = await authenticatedResponse.json()
      expect(isOpenAiLikeModelsListBody(modelsBody)).toBe(true)
      if (!isOpenAiLikeModelsListBody(modelsBody)) {
        throw new Error('Expected OpenAI-compatible models list response in public gateway models anonymous partition smoke test')
      }

      expect(modelsBody.data.length).toBeGreaterThan(0)
      expect(modelsBody.data.some((candidateModel) => candidateModel.id === bootstrapBody.model)).toBe(true)

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models token-present rotating bearer churn is coarse-rate-limited before auth when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()
    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `models-token-present-churn-success-path-should-not-run-${randomUUID()}`

    let modelsSuccessPathInvocationCount = 0
    let rotatingAuthorizationHeaders: readonly string[] = []
    let rotatingBearerTokens: readonly string[] = []

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway models token-present churn smoke test')
      }

      setApiV1ModelsSuccessObserverForTests(async () => {
        modelsSuccessPathInvocationCount += 1
        throw new Error(sentinel)
      })

      rotatingBearerTokens = Array.from({ length: 21 }, () => `eak_real_smoke_rotating_${randomUUID()}`)
      rotatingAuthorizationHeaders = rotatingBearerTokens.map((rotatingToken) => `Bearer ${rotatingToken}`)

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const rotatingRequest = new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: Object.freeze({
            authorization: rotatingAuthorizationHeaders[attempt],
          }),
        })

        const unauthorizedResponse = await GET_V1_MODELS(rotatingRequest)
        expect(unauthorizedResponse.status).toBe(401)
        expect(unauthorizedResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      }

      const twentyFirstRotatingRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: rotatingAuthorizationHeaders[20],
        }),
      })

      const rateLimitedResponse = await GET_V1_MODELS(twentyFirstRotatingRequest)
      expect(rateLimitedResponse.status).toBe(429)
      expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()
      const contentType = rateLimitedResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const rateLimitedBody = await rateLimitedResponse.json()
      expect(rateLimitedBody).toStrictEqual({ success: false, data: null, error: 'rate_limited' })

      const serialized = JSON.stringify(rateLimitedBody)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      for (const rotatingAuthorizationHeader of rotatingAuthorizationHeaders) {
        assertNoSensitiveValue(serialized, 'rotating authorization header', rotatingAuthorizationHeader)
      }
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(modelsSuccessPathInvocationCount).toBe(0)
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
        ...rotatingAuthorizationHeaders,
        ...rotatingBearerTokens,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway invalid bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const invalidBearerToken = `invalid-bearer-${randomUUID()}`
    const invalidAuthorizationHeader = `Bearer ${invalidBearerToken}`
    const sentinel = `invalid-bearer-models-success-path-should-not-run-${randomUUID()}`
    let modelsSuccessPathInvocationCount = 0

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setApiV1ModelsSuccessObserverForTests(async () => {
        modelsSuccessPathInvocationCount += 1
        throw new Error(sentinel)
      })

      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: invalidAuthorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(401)
      expect(modelsResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = modelsResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const modelsBody = await modelsResponse.json()

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'invalid bearer token', invalidBearerToken)
      assertNoSensitiveValue(serialized, 'invalid authorization header', invalidAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(modelsSuccessPathInvocationCount).toBe(0)
      expect(modelsBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        invalidBearerToken,
        invalidAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('models malformed bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const malformedAuthorizationHeader = `Token malformed-${randomUUID()}`
    const sentinel = `malformed-bearer-models-success-path-should-not-run-${randomUUID()}`
    let modelsSuccessPathInvocationCount = 0

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setApiV1ModelsSuccessObserverForTests(async () => {
        modelsSuccessPathInvocationCount += 1
        throw new Error(sentinel)
      })

      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: malformedAuthorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(401)
      expect(modelsResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = modelsResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const modelsBody = await modelsResponse.json()

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'malformed authorization header', malformedAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(modelsSuccessPathInvocationCount).toBe(0)
      expect(modelsBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        malformedAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('models missing bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `missing-bearer-models-success-path-should-not-run-${randomUUID()}`
    let modelsSuccessPathInvocationCount = 0

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setApiV1ModelsSuccessObserverForTests(async () => {
        modelsSuccessPathInvocationCount += 1
        throw new Error(sentinel)
      })

      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(401)
      expect(modelsResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = modelsResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const modelsBody = await modelsResponse.json()

      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(modelsSuccessPathInvocationCount).toBe(0)
      expect(modelsBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway models authenticated success observer failure real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()
    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `models-success-observer-failure-${randomUUID()}`

    let buyerApiKey = ''
    let modelsSuccessPathInvocationCount = 0

    resetApiV1ModelsRouteRateLimiterForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway models success observer failure smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setApiV1ModelsSuccessObserverForTests(async () => {
        modelsSuccessPathInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: Object.freeze({
          authorization: authorizationHeader,
        }),
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      expect(modelsResponse.status).toBe(503)
      expect(modelsResponse.headers.get('www-authenticate')).toBeNull()
      const contentType = modelsResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const modelsBody = await modelsResponse.json()
      const serialized = JSON.stringify(modelsBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(modelsSuccessPathInvocationCount).toBe(1)
      expect(modelsBody).toStrictEqual({ success: false, data: null, error: 'upstream_unavailable' })
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetApiV1ModelsRouteRateLimiterForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat limiter is bearer-partitioned and fails closed on the 21st authenticated request when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `chat-rate-limit-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0
    let buyerApiKey = ''

    resetV1ChatCompletionsRouteRateLimiterForTests()
    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway chat rate-limit smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const unauthorizedResponse = await POST_V1_CHAT_COMPLETIONS(
          new NextRequest('http://localhost/api/v1/chat/completions', {
            method: 'POST',
            headers: Object.freeze({ 'content-type': 'application/json' }),
            body: JSON.stringify(
              Object.freeze({
                model: env.streamModel,
                stream: false,
                messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
              }),
            ),
          }),
        )
        expect(unauthorizedResponse.status).toBe(401)
      }

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const createValidBearerRequest = (): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const allowedResponse = await POST_V1_CHAT_COMPLETIONS(createValidBearerRequest())
        expect(allowedResponse.status).toBe(503)
      }

      expect(gatewayInvocationCount).toBe(20)

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(createValidBearerRequest())

      expect(chatResponse.status).toBe(429)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'rate_limited' })

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(20)
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteRateLimiterForTests()
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway streaming chat limiter fails closed on 21st authenticated stream request when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `streaming-chat-rate-limit-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0
    let buyerApiKey = ''

    resetV1ChatCompletionsRouteRateLimiterForTests()
    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming chat rate-limit smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const createValidStreamingRequest = (): NextRequest => new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      for (let attempt = 0; attempt < 20; attempt += 1) {
        const allowedResponse = await POST_V1_CHAT_COMPLETIONS(createValidStreamingRequest())
        expect(allowedResponse.status).toBe(503)
      }

      expect(gatewayInvocationCount).toBe(20)

      const rateLimitedResponse = await POST_V1_CHAT_COMPLETIONS(createValidStreamingRequest())
      expect(rateLimitedResponse.status).toBe(429)
      expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()

      const contentType = rateLimitedResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const bodyText = await rateLimitedResponse.text()
      expect(bodyText).not.toContain('data: [DONE]')
      expect(bodyText).not.toContain('data: ')

      const chatBody = JSON.parse(bodyText) as unknown
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'rate_limited' })

      assertNoSensitiveValue(bodyText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(bodyText, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(bodyText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(bodyText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(bodyText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(bodyText, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(bodyText, 'sentinel string', sentinel)
      assertNoSensitivePattern(bodyText)
      assertNoKmsUri(bodyText)

      expect(gatewayInvocationCount).toBe(20)
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteRateLimiterForTests()
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat invalid bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const invalidBearerToken = `invalid-bearer-${randomUUID()}`
    const invalidAuthorizationHeader = `Bearer ${invalidBearerToken}`
    const sentinel = `invalid-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: invalidAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'invalid bearer token', invalidBearerToken)
      assertNoSensitiveValue(serialized, 'invalid authorization header', invalidAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        invalidBearerToken,
        invalidAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat missing bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `missing-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()

      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [env.connectorAccountRef, env.bearerToken, env.baseUrl, sentinel])
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat malformed bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const malformedAuthorizationHeader = `Token malformed-${randomUUID()}`
    const sentinel = `malformed-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: malformedAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'malformed authorization header', malformedAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        malformedAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming invalid bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const invalidBearerToken = `invalid-bearer-${randomUUID()}`
    const invalidAuthorizationHeader = `Bearer ${invalidBearerToken}`
    const sentinel = `streaming-invalid-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: invalidAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'invalid bearer token', invalidBearerToken)
      assertNoSensitiveValue(serialized, 'invalid authorization header', invalidAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        invalidBearerToken,
        invalidAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming malformed bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const malformedAuthorizationHeader = `Token malformed-${randomUUID()}`
    const sentinel = `streaming-malformed-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: malformedAuthorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'malformed authorization header', malformedAuthorizationHeader)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      const sanitizedError = sanitizeUnknownError(error, [
        malformedAuthorizationHeader,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming missing bearer real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `streaming-missing-bearer-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)
      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(401)
      expect(chatResponse.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'unauthorized' })
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [env.connectorAccountRef, env.bearerToken, env.baseUrl, sentinel])
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat valid bearer invalid request body real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `valid-bearer-invalid-request-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0
    let buyerApiKey = ''

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway valid bearer invalid request smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(400)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'invalid_request' })
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming valid bearer invalid request body real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `streaming-valid-bearer-invalid-request-chat-handler-should-not-run-${randomUUID()}`
    let gatewayInvocationCount = 0
    let buyerApiKey = ''

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming valid bearer invalid request smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(400)
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).toContain('application/json')
      expect(contentType).not.toContain('text/event-stream')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(0)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'invalid_request' })
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat gateway handler failure real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `gateway-handler-failure-${randomUUID()}`

    let buyerApiKey = ''
    let gatewayInvocationCount = 0

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway handler failure smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: false,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(503)

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(1)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'upstream_unavailable' })
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway chat streaming gateway handler failure real smoke fails closed when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewaySmoke(env)) {
      return
    }

    assertEnabledPublicGatewaySmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`
    const sentinel = `streaming-gateway-handler-failure-${randomUUID()}`

    let buyerApiKey = ''
    let gatewayInvocationCount = 0

    resetV1ChatCompletionsRouteStateForTests()

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming handler failure smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      setV1ChatCompletionsGatewayHandlerForTests(async () => {
        gatewayInvocationCount += 1
        throw new Error(sentinel)
      })

      const authorizationHeader = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: authorizationHeader,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with ok.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(503)
      const contentType = chatResponse.headers.get('content-type') ?? ''
      expect(contentType).not.toContain('text/event-stream')
      expect(contentType).toContain('application/json')

      const chatBody = await chatResponse.json()
      const serialized = JSON.stringify(chatBody)
      assertNoSensitiveValue(serialized, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(serialized, 'authorization header', authorizationHeader)
      assertNoSensitiveValue(serialized, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(serialized, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(serialized, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(serialized, 'sidecar base url', env.baseUrl)
      assertNoSensitiveValue(serialized, 'sentinel string', sentinel)
      assertNoSensitivePattern(serialized)
      assertNoKmsUri(serialized)

      expect(gatewayInvocationCount).toBe(1)
      expect(chatBody).toStrictEqual({ success: false, data: null, error: 'upstream_unavailable' })
    } catch (error: unknown) {
      const buyerAuthorizationHeader = buyerApiKey.length > 0 ? `Bearer ${buyerApiKey}` : ''
      const sanitizedError = sanitizeUnknownError(error, [
        buyerApiKey,
        buyerAuthorizationHeader,
        bootstrapToken,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
        sentinel,
      ])
      assertSanitizedErrorHasNoSensitivePatterns(sanitizedError)
      throw sanitizedError
    } finally {
      resetV1ChatCompletionsRouteStateForTests()
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway streaming real smoke is skipped by default and validates bootstrap-to-chat SSE flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewayStreamingSmoke(env)) {
      return
    }

    assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const bearerToken = `Bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: bearerToken,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with a short greeting.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('content-type') ?? '').toContain('text/event-stream')

      const streamText = await chatResponse.text()
      expect(streamText.length).toBeGreaterThan(0)
      expect(streamText).toContain('data:')
      expect(streamText).toContain('data: [DONE]')

      const dataLines = streamText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      expect(dataLines.length).toBeGreaterThan(0)

      let hasContentDelta = false
      for (const dataLine of dataLines) {
        const framePayload = dataLine.slice('data: '.length)

        try {
          const parsed = JSON.parse(framePayload) as unknown
          if (!isPlainObject(parsed) || !Array.isArray(parsed.choices)) {
            continue
          }

          for (const choice of parsed.choices) {
            if (!isPlainObject(choice)) {
              continue
            }

            const choiceDelta = choice.delta
            if (isPlainObject(choiceDelta) && typeof choiceDelta.content === 'string' && choiceDelta.content.length > 0) {
              hasContentDelta = true
            }

            const choiceMessage = choice.message
            if (isPlainObject(choiceMessage) && typeof choiceMessage.content === 'string' && choiceMessage.content.length > 0) {
              hasContentDelta = true
            }
          }
        } catch {
          continue
        }
      }

      expect(hasContentDelta).toBe(true)

      assertNoSensitiveValue(streamText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(streamText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(streamText, 'bearer token', bearerToken)
      assertNoSensitiveValue(streamText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(streamText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(streamText, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(streamText)
      assertNoKmsUri(streamText)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway streaming lowercase bearer real smoke is skipped by default and validates bootstrap-to-chat SSE flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewayStreamingSmoke(env)) {
      return
    }

    assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming lowercase bearer smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const lowercaseBearerToken = `bearer ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: lowercaseBearerToken,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with a short greeting.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('content-type') ?? '').toContain('text/event-stream')
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const streamText = await chatResponse.text()
      expect(streamText.length).toBeGreaterThan(0)
      expect(streamText).toContain('data:')
      expect(streamText).toContain('data: [DONE]')

      const dataLines = streamText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      expect(dataLines.length).toBeGreaterThan(0)

      let hasContentDelta = false
      for (const dataLine of dataLines) {
        const framePayload = dataLine.slice('data: '.length)

        try {
          const parsed = JSON.parse(framePayload) as unknown
          if (!isPlainObject(parsed) || !Array.isArray(parsed.choices)) {
            continue
          }

          for (const choice of parsed.choices) {
            if (!isPlainObject(choice)) {
              continue
            }

            const choiceDelta = choice.delta
            if (isPlainObject(choiceDelta) && typeof choiceDelta.content === 'string' && choiceDelta.content.length > 0) {
              hasContentDelta = true
            }

            const choiceMessage = choice.message
            if (isPlainObject(choiceMessage) && typeof choiceMessage.content === 'string' && choiceMessage.content.length > 0) {
              hasContentDelta = true
            }
          }
        } catch {
          continue
        }
      }

      expect(hasContentDelta).toBe(true)

      assertNoSensitiveValue(streamText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(streamText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(streamText, 'lowercase bearer token', lowercaseBearerToken)
      assertNoSensitiveValue(streamText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(streamText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(streamText, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(streamText)
      assertNoKmsUri(streamText)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `bearer ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway streaming uppercase bearer real smoke is skipped by default and validates bootstrap-to-chat SSE flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewayStreamingSmoke(env)) {
      return
    }

    assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming uppercase bearer smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const uppercaseBearerToken = `BEARER ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: uppercaseBearerToken,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with a short greeting.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('content-type') ?? '').toContain('text/event-stream')
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const streamText = await chatResponse.text()
      expect(streamText.length).toBeGreaterThan(0)
      expect(streamText).toContain('data:')
      expect(streamText).toContain('data: [DONE]')

      const dataLines = streamText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      expect(dataLines.length).toBeGreaterThan(0)

      let hasContentDelta = false
      for (const dataLine of dataLines) {
        const framePayload = dataLine.slice('data: '.length)

        try {
          const parsed = JSON.parse(framePayload) as unknown
          if (!isPlainObject(parsed) || !Array.isArray(parsed.choices)) {
            continue
          }

          for (const choice of parsed.choices) {
            if (!isPlainObject(choice)) {
              continue
            }

            const choiceDelta = choice.delta
            if (isPlainObject(choiceDelta) && typeof choiceDelta.content === 'string' && choiceDelta.content.length > 0) {
              hasContentDelta = true
            }

            const choiceMessage = choice.message
            if (isPlainObject(choiceMessage) && typeof choiceMessage.content === 'string' && choiceMessage.content.length > 0) {
              hasContentDelta = true
            }
          }
        } catch {
          continue
        }
      }

      expect(hasContentDelta).toBe(true)

      assertNoSensitiveValue(streamText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(streamText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(streamText, 'uppercase bearer token', uppercaseBearerToken)
      assertNoSensitiveValue(streamText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(streamText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(streamText, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(streamText)
      assertNoKmsUri(streamText)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `BEARER ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })

  test('public gateway streaming multi-space bearer real smoke is skipped by default and validates bootstrap-to-chat SSE flow when enabled', async () => {
    const env = readSmokeEnv()

    if (!shouldRunPublicGatewayStreamingSmoke(env)) {
      return
    }

    assertEnabledPublicGatewayStreamingSmokeEnvIsComplete(env)
    parseAndAssertLoopbackBaseUrl(env.baseUrl)

    const originalEnv = snapshotPublicGatewaySmokeProcessEnv()

    const bootstrapToken = `dev-bootstrap-${randomUUID()}`

    let buyerApiKey = ''

    try {
      applyPublicGatewaySmokeProcessEnv(env.connectorAccountRef, env.streamModel, bootstrapToken)

      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: Object.freeze({
          'x-dev-buyer-bootstrap-token': bootstrapToken,
        }),
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      expect(bootstrapResponse.status).toBe(200)

      const bootstrapBody = await bootstrapResponse.json()
      expect(isDevBuyerBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isDevBuyerBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('Expected dev buyer bootstrap success response in public gateway streaming multi-space bearer smoke test')
      }

      expect(bootstrapBody.model).toBe(env.streamModel)
      buyerApiKey = bootstrapBody.buyerApiKey
      expect(buyerApiKey.trim().length).toBeGreaterThan(0)

      const multiSpaceBearerToken = `Bearer   ${buyerApiKey}`
      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: Object.freeze({
          authorization: multiSpaceBearerToken,
          'content-type': 'application/json',
        }),
        body: JSON.stringify(
          Object.freeze({
            model: env.streamModel,
            stream: true,
            messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with a short greeting.' })]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('content-type') ?? '').toContain('text/event-stream')
      expect(chatResponse.headers.get('www-authenticate')).toBeNull()

      const streamText = await chatResponse.text()
      expect(streamText.length).toBeGreaterThan(0)
      expect(streamText).toContain('data:')
      expect(streamText).toContain('data: [DONE]')

      const dataLines = streamText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
      expect(dataLines.length).toBeGreaterThan(0)

      let hasContentDelta = false
      for (const dataLine of dataLines) {
        const framePayload = dataLine.slice('data: '.length)

        try {
          const parsed = JSON.parse(framePayload) as unknown
          if (!isPlainObject(parsed) || !Array.isArray(parsed.choices)) {
            continue
          }

          for (const choice of parsed.choices) {
            if (!isPlainObject(choice)) {
              continue
            }

            const choiceDelta = choice.delta
            if (isPlainObject(choiceDelta) && typeof choiceDelta.content === 'string' && choiceDelta.content.length > 0) {
              hasContentDelta = true
            }

            const choiceMessage = choice.message
            if (isPlainObject(choiceMessage) && typeof choiceMessage.content === 'string' && choiceMessage.content.length > 0) {
              hasContentDelta = true
            }
          }
        } catch {
          continue
        }
      }

      expect(hasContentDelta).toBe(true)

      assertNoSensitiveValue(streamText, 'buyer api key', buyerApiKey)
      assertNoSensitiveValue(streamText, 'bootstrap token', bootstrapToken)
      assertNoSensitiveValue(streamText, 'authorization header', multiSpaceBearerToken)
      assertNoSensitiveValue(streamText, 'connector account reference', env.connectorAccountRef)
      assertNoSensitiveValue(streamText, 'sidecar bearer token', env.bearerToken)
      assertNoSensitiveValue(streamText, 'sidecar base url', env.baseUrl)
      assertNoSensitivePattern(streamText)
      assertNoKmsUri(streamText)
    } catch (error: unknown) {
      throw sanitizeUnknownError(error, [
        buyerApiKey,
        bootstrapToken,
        `Bearer   ${buyerApiKey}`,
        env.connectorAccountRef,
        env.bearerToken,
        env.baseUrl,
      ])
    } finally {
      restorePublicGatewaySmokeProcessEnv(originalEnv)
    }
  })
})
