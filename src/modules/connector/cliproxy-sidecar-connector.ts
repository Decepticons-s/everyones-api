import { z } from 'zod'

import { assertPublicSidecarPath, scrubSafeConnectorMessage } from './connector-safety'
import { ConnectorCompletionNotCompletedError, ConnectorCompletionUnknownError } from './supplier-connector'
import type {
  CompleteConnectionRequest,
  CompleteConnectionResult,
  ConnectorStreamEvent,
  ExecuteStreamingRequest,
  RefreshHealthResult,
  StartConnectionRequest,
  StartedConnectionResult,
  SupplierConnector,
} from './supplier-connector'

export type AuthorizationUrlAllowlistEntry = Readonly<{
  protocol: 'https:' | 'http:'
  hostname: string
  port?: string
  pathPrefix: string
}>

export type CLIProxySidecarConfig = Readonly<{
  baseUrl: string
  timeoutMs: number
  authorizationUrlAllowlist: readonly AuthorizationUrlAllowlistEntry[]
  bearerToken?: string
  managementBaseUrl?: string
  managementBearerToken?: string
  streamingBaseUrl?: string
  streamingBearerToken?: string
  allowHttp?: boolean
}>

type CLIProxySidecarConnectorDependencies = Readonly<{
  config: CLIProxySidecarConfig
  fetch?: typeof fetch
}>

const connectorRefMaxLength = 512
const accountLabelMaxLength = 256
const planTierMaxLength = 64
const supportedModelMaxLength = 256
const authorizationUrlMaxLength = 8192
const disallowedSidecarResponseTextCharsRegex = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

const startResponseSchema = z.strictObject({
  authorizationUrl: z
    .string()
    .min(1)
    .max(authorizationUrlMaxLength)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  connectorSessionRef: z
    .string()
    .min(1)
    .max(connectorRefMaxLength)
    .refine((value) => value.trim().length > 0)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  expiresAt: z.string().datetime({ offset: true }),
})

const completeResponseSchema = z.strictObject({
  connectorAccountRef: z
    .string()
    .min(1)
    .max(connectorRefMaxLength)
    .refine((value) => value.trim().length > 0)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  encryptedCredentialRef: z
    .string()
    .min(1)
    .max(connectorRefMaxLength)
    .refine((value) => value.trim().length > 0)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  accountLabel: z
    .string()
    .min(1)
    .max(accountLabelMaxLength)
    .refine((value) => value.trim().length > 0)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  connectedAt: z.string().datetime({ offset: true }),
  planTier: z
    .string()
    .min(1)
    .max(planTierMaxLength)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value))
    .nullable()
    .optional(),
})

const completeBusinessFailureSchema = z.strictObject({
  status: z.literal('failed'),
  reason: z.literal('completion_not_completed'),
})

const maxJsonResponseBodyBytes = 64 * 1024
const maxStreamingResponseBodyBytes = 2 * 1024 * 1024
const maxStreamingLineBytes = 64 * 1024
const maxPlatformTimeoutMs = 2_147_483_647
const startPath = '/supplier-connections/start'
const completePath = '/supplier-connections/complete'
const refreshHealthPath = '/supplier-accounts/refresh-health'
const streamingPath = '/supplier-chat/completions/stream'

const refreshHealthResponseSchema = z.strictObject({
  status: z.literal('checked'),
  healthState: z.enum(['unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown']),
  supportedModels: z
    .array(
      z
        .string()
        .min(1)
        .max(supportedModelMaxLength)
        .refine((value) => value.trim().length > 0)
        .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
    )
    .optional(),
  checkedAt: z.string().datetime({ offset: true }),
  lastTokenRefreshAt: z.string().datetime({ offset: true }).nullable(),
  cooldownUntil: z.string().datetime({ offset: true }).nullable(),
  safeMessage: z
    .string()
    .min(1)
    .max(1024)
    .refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value))
    .optional(),
})

const connectorUsageSchema = z.strictObject({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  billableUnits: z.number().int().min(0),
})

const toolCallDeltaSchema = z.strictObject({
  index: z.number().int().min(0).max(128),
  id: z.string().min(1).max(connectorRefMaxLength).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)).optional(),
  type: z.literal('function').optional(),
  function: z.strictObject({
    name: z.string().min(1).max(256).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)).optional(),
    arguments: z.string().max(64 * 1024).optional(),
  }).optional(),
})

const streamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('first_token'),
    occurredAt: z.string().datetime({ offset: true }),
    upstreamRequestId: z.string().min(1).max(connectorRefMaxLength).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  }),
  z.strictObject({
    type: z.literal('chunk'),
    occurredAt: z.string().datetime({ offset: true }),
    delta: z.string().max(64 * 1024).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  }),
  z.strictObject({
    type: z.literal('tool_call_delta'),
    occurredAt: z.string().datetime({ offset: true }),
    toolCallDelta: toolCallDeltaSchema,
  }),
  z.strictObject({
    type: z.literal('usage_received'),
    occurredAt: z.string().datetime({ offset: true }),
    usage: connectorUsageSchema,
  }),
  z.strictObject({
    type: z.literal('completed'),
    occurredAt: z.string().datetime({ offset: true }),
  }),
  z.strictObject({
    type: z.literal('upstream_failed'),
    occurredAt: z.string().datetime({ offset: true }),
    retryable: z.boolean(),
    afterFirstToken: z.boolean(),
    failureCode: z.string().min(1).max(connectorRefMaxLength).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
    safeMessage: z.string().min(1).max(1024).refine((value) => !disallowedSidecarResponseTextCharsRegex.test(value)),
  }),
])

export function createCLIProxySidecarConnector(dependencies: CLIProxySidecarConnectorDependencies): SupplierConnector {
  const fetchImplementation = dependencies.fetch ?? fetch
  const config = normalizeConfig(dependencies.config)

  return Object.freeze({
    startConnection: async (request): Promise<StartedConnectionResult> => startConnection(fetchImplementation, config, request),
    completeConnection: async (request): Promise<CompleteConnectionResult> => completeConnection(fetchImplementation, config, request),
    refreshHealth: async (request): Promise<RefreshHealthResult> => refreshHealth(fetchImplementation, config, request),
    executeStreamingRequest: async function* (request: ExecuteStreamingRequest): AsyncIterable<ConnectorStreamEvent> {
      for await (const event of executeStreamingRequest(fetchImplementation, config, request)) {
        yield event
      }
    },
  })
}

async function startConnection(fetchImplementation: typeof fetch, config: CLIProxySidecarConfig, request: StartConnectionRequest): Promise<StartedConnectionResult> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs)

  try {
    const response = await fetchImplementation(new URL(startPath, getManagementBaseUrl(config)).toString(), {
      method: 'POST',
      headers: createHeaders(getManagementBearerToken(config)),
      body: JSON.stringify({ supplierUserId: request.supplierUserId, provider: request.provider }),
      redirect: 'manual',
      signal: controller.signal,
    })

    if (response.status < 200 || response.status >= 300) {
      throw new Error('cliproxy_sidecar_start_failed')
    }

    const body = await readBoundedResponseBody(response)
    const parsedBody = startResponseSchema.parse(parseJsonResponseBody(response, body))
    assertAllowedAuthorizationUrl(parsedBody.authorizationUrl, config.authorizationUrlAllowlist)

    return Object.freeze({
      status: 'started' as const,
      connectorType: 'cliproxy_sidecar' as const,
      provider: request.provider,
      authorizationUrl: parsedBody.authorizationUrl,
      connectorSessionRef: parsedBody.connectorSessionRef,
      expiresAt: parsedBody.expiresAt,
    })
  } catch {
    throw new Error('cliproxy_sidecar_start_failed')
  } finally {
    clearTimeout(timeout)
  }
}

async function completeConnection(
  fetchImplementation: typeof fetch,
  config: CLIProxySidecarConfig,
  request: CompleteConnectionRequest,
): Promise<Extract<CompleteConnectionResult, { status: 'connected' }>> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs)
  let response: Response

  try {
    response = await fetchImplementation(new URL(completePath, getManagementBaseUrl(config)).toString(), {
      method: 'POST',
      headers: createHeaders(getManagementBearerToken(config)),
      body: JSON.stringify({ supplierUserId: request.supplierUserId, provider: request.provider, connectorSessionRef: request.connectorSessionRef }),
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timeout)
    throw new ConnectorCompletionUnknownError()
  }

  try {
    if (response.status < 200 || response.status >= 300) {
      await assertExplicitCompleteBusinessFailure(response)
      throw new ConnectorCompletionNotCompletedError()
    }

    return await parseCompletedConnectionResponse(response, request.provider)
  } finally {
    clearTimeout(timeout)
  }
}

async function refreshHealth(
  fetchImplementation: typeof fetch,
  config: CLIProxySidecarConfig,
  request: Parameters<SupplierConnector['refreshHealth']>[0],
): Promise<Extract<RefreshHealthResult, { status: 'checked' }>> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs)

  try {
    const response = await fetchImplementation(new URL(refreshHealthPath, getManagementBaseUrl(config)).toString(), {
      method: 'POST',
      headers: createHeaders(getManagementBearerToken(config)),
      body: JSON.stringify({
        supplierAccountId: request.supplierAccountId,
        provider: request.provider,
        connectorAccountRef: request.connectorAccountRef,
      }),
      redirect: 'manual',
      signal: controller.signal,
    })

    if (response.status < 200 || response.status >= 300) {
      throw new Error('cliproxy_sidecar_refresh_health_failed')
    }

    const body = await readBoundedResponseBody(response)
    const parsedBody = refreshHealthResponseSchema.parse(parseJsonResponseBody(response, body))
    const normalizedSafeMessage = parsedBody.safeMessage ? scrubSafeConnectorMessage(parsedBody.safeMessage).trim() : ''

    return Object.freeze({
      status: 'checked' as const,
      healthState: parsedBody.healthState,
      supportedModels: Object.freeze(parsedBody.supportedModels ?? []),
      checkedAt: parsedBody.checkedAt,
      lastTokenRefreshAt: parsedBody.lastTokenRefreshAt,
      cooldownUntil: parsedBody.cooldownUntil,
      ...(normalizedSafeMessage ? { safeMessage: normalizedSafeMessage } : {}),
    })
  } catch {
    throw new Error('cliproxy_sidecar_refresh_health_failed')
  } finally {
    clearTimeout(timeout)
  }
}

async function* executeStreamingRequest(
  fetchImplementation: typeof fetch,
  config: CLIProxySidecarConfig,
  request: ExecuteStreamingRequest,
): AsyncIterable<ConnectorStreamEvent> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs)

  try {
    const response = await fetchImplementation(new URL(streamingPath, getStreamingBaseUrl(config)).toString(), {
      method: 'POST',
      headers: createHeaders(getStreamingBearerToken(config)),
      body: JSON.stringify({
        supplierAccountId: request.supplierAccountId,
        connectorAccountRef: request.connectorAccountRef,
        authId: request.authId,
        executionSessionId: request.executionSessionId,
        provider: request.provider,
        model: request.model,
        messages: request.messages.map((message) => Object.freeze({ role: message.role, content: message.content })),
        ...(request.toolConfig?.tools ? { tools: request.toolConfig.tools } : {}),
        ...(request.toolConfig?.toolChoice ? { tool_choice: request.toolConfig.toolChoice } : {}),
        ...(typeof request.toolConfig?.parallelToolCalls === 'boolean' ? { parallel_tool_calls: request.toolConfig.parallelToolCalls } : {}),
        stream: true,
      }),
      redirect: 'manual',
      signal: controller.signal,
    })

    if (response.status < 200 || response.status >= 300) {
      throw new Error('cliproxy_sidecar_streaming_failed')
    }

    assertJsonLinesContentType(response)

    const reader = response.body?.getReader()
    if (!reader) {
      return
    }

    const decoder = new TextDecoder()
    let totalBytes = 0
    let buffered = ''

    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        const trailingLine = buffered.trim()
        if (trailingLine.length > 0) {
          assertStreamingLineByteLength(trailingLine)
          const parsedEvent = streamEventSchema.parse(JSON.parse(trailingLine))
          yield normalizeStreamEvent(parsedEvent)
        }
        return
      }

      totalBytes += value.byteLength
      if (totalBytes > maxStreamingResponseBodyBytes) {
        await reader.cancel()
        throw new Error('cliproxy_sidecar_response_too_large')
      }

      buffered += decoder.decode(value, { stream: true })

      const lines = buffered.split(/\r?\n/u)
      buffered = lines.pop() ?? ''

      for (const line of lines) {
        const trimmedLine = line.trim()
        if (trimmedLine.length === 0) {
          continue
        }

        assertStreamingLineByteLength(trimmedLine)
        const parsedEvent = streamEventSchema.parse(JSON.parse(trimmedLine))
        yield normalizeStreamEvent(parsedEvent)
      }
    }
  } catch {
    throw new Error('cliproxy_sidecar_streaming_failed')
  } finally {
    clearTimeout(timeout)
  }
}

async function parseCompletedConnectionResponse(
  response: Response,
  provider: CompleteConnectionRequest['provider'],
): Promise<Extract<CompleteConnectionResult, { status: 'connected' }>> {
  try {
    const body = await readBoundedResponseBody(response)
    const parsedBody = completeResponseSchema.parse(parseJsonResponseBody(response, body))

    return Object.freeze({
      status: 'connected' as const,
      provider,
      connectorType: 'cliproxy_sidecar' as const,
      connectorAccountRef: parsedBody.connectorAccountRef,
      encryptedCredentialRef: parsedBody.encryptedCredentialRef,
      accountLabel: parsedBody.accountLabel,
      connectedAt: parsedBody.connectedAt,
      planTier: parsedBody.planTier ?? null,
    })
  } catch {
    throw new ConnectorCompletionUnknownError()
  }
}

async function assertExplicitCompleteBusinessFailure(response: Response): Promise<void> {
  try {
    const body = await readBoundedResponseBody(response)
    completeBusinessFailureSchema.parse(parseJsonResponseBody(response, body))
  } catch {
    throw new ConnectorCompletionUnknownError()
  }
}

function createHeaders(rawBearerToken?: string): HeadersInit {
  const bearerToken = rawBearerToken?.trim()

  return Object.freeze({
    'content-type': 'application/json',
    accept: 'application/json',
    ...(bearerToken ? { authorization: `Bearer ${bearerToken}` } : {}),
  })
}

function getManagementBaseUrl(config: CLIProxySidecarConfig): string {
  return config.managementBaseUrl ?? config.baseUrl
}

function getManagementBearerToken(config: CLIProxySidecarConfig): string | undefined {
  return config.managementBearerToken ?? config.bearerToken
}

function getStreamingBaseUrl(config: CLIProxySidecarConfig): string {
  return config.streamingBaseUrl ?? config.baseUrl
}

function getStreamingBearerToken(config: CLIProxySidecarConfig): string | undefined {
  return config.streamingBearerToken ?? config.bearerToken
}

function parseJsonResponseBody(response: Response, body: string): unknown {
  assertJsonContentType(response)
  return JSON.parse(body)
}

function assertJsonContentType(response: Response): void {
  const contentType = response.headers.get('content-type')?.trim().toLowerCase() ?? ''
  const isValidJsonContentType = /^application\/json(?:\s*;.*)?$/.test(contentType)

  if (!isValidJsonContentType) {
    throw new Error('cliproxy_sidecar_response_invalid_content_type')
  }
}

function assertJsonLinesContentType(response: Response): void {
  const contentType = response.headers.get('content-type')?.trim().toLowerCase() ?? ''
  const isValidJsonLinesContentType = /^application\/(?:x-ndjson|jsonl|ndjson)(?:\s*;.*)?$/.test(contentType)

  if (!isValidJsonLinesContentType) {
    throw new Error('cliproxy_sidecar_response_invalid_content_type')
  }
}

async function readBoundedResponseBody(response: Response): Promise<string> {
  const reader = response.body?.getReader()

  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let byteLength = 0

  while (true) {
    const { done, value } = await reader.read()

    if (done) {
      return new TextDecoder().decode(concatChunks(chunks, byteLength))
    }

    byteLength += value.byteLength

    if (byteLength > maxJsonResponseBodyBytes) {
      await reader.cancel()
      throw new Error('cliproxy_sidecar_response_too_large')
    }

    chunks.push(value)
  }
}

function normalizeStreamEvent(parsedEvent: z.infer<typeof streamEventSchema>): ConnectorStreamEvent {
  if (parsedEvent.type === 'first_token') {
    return Object.freeze({
      type: 'first_token' as const,
      occurredAt: parsedEvent.occurredAt,
      upstreamRequestId: parsedEvent.upstreamRequestId,
    })
  }

  if (parsedEvent.type === 'chunk') {
    return Object.freeze({
      type: 'chunk' as const,
      occurredAt: parsedEvent.occurredAt,
      delta: parsedEvent.delta,
    })
  }

  if (parsedEvent.type === 'tool_call_delta') {
    return Object.freeze({
      type: 'tool_call_delta' as const,
      occurredAt: parsedEvent.occurredAt,
      toolCallDelta: Object.freeze({
        index: parsedEvent.toolCallDelta.index,
        ...(parsedEvent.toolCallDelta.id ? { id: parsedEvent.toolCallDelta.id } : {}),
        ...(parsedEvent.toolCallDelta.type ? { type: parsedEvent.toolCallDelta.type } : {}),
        ...(parsedEvent.toolCallDelta.function
          ? {
              function: Object.freeze({
                ...(parsedEvent.toolCallDelta.function.name ? { name: parsedEvent.toolCallDelta.function.name } : {}),
                ...(typeof parsedEvent.toolCallDelta.function.arguments === 'string' ? { arguments: parsedEvent.toolCallDelta.function.arguments } : {}),
              }),
            }
          : {}),
      }),
    })
  }

  if (parsedEvent.type === 'usage_received') {
    return Object.freeze({
      type: 'usage_received' as const,
      occurredAt: parsedEvent.occurredAt,
      usage: Object.freeze({
        inputTokens: parsedEvent.usage.inputTokens,
        outputTokens: parsedEvent.usage.outputTokens,
        billableUnits: parsedEvent.usage.billableUnits,
      }),
    })
  }

  if (parsedEvent.type === 'completed') {
    return Object.freeze({
      type: 'completed' as const,
      occurredAt: parsedEvent.occurredAt,
    })
  }

  const normalizedSafeMessage = scrubSafeConnectorMessage(parsedEvent.safeMessage).trim()

  return Object.freeze({
    type: 'upstream_failed' as const,
    occurredAt: parsedEvent.occurredAt,
    retryable: parsedEvent.retryable,
    afterFirstToken: parsedEvent.afterFirstToken,
    failureCode: parsedEvent.failureCode,
    safeMessage: normalizedSafeMessage || 'upstream failed',
  })
}

function concatChunks(chunks: readonly Uint8Array[], byteLength: number): Uint8Array {
  const body = new Uint8Array(byteLength)
  let offset = 0

  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }

  return body
}

function assertStreamingLineByteLength(line: string): void {
  const byteLength = new TextEncoder().encode(line).byteLength

  if (byteLength > maxStreamingLineBytes) {
    throw new Error('cliproxy_sidecar_response_line_too_large')
  }
}

function assertAllowedAuthorizationUrl(authorizationUrl: string, allowlist: readonly AuthorizationUrlAllowlistEntry[]): void {
  const parsedUrl = parseAuthorizationUrl(authorizationUrl)
  const hostname = parsedUrl.hostname.toLowerCase()

  if (parsedUrl.username || parsedUrl.password) {
    throw new Error('cliproxy_sidecar_authorization_url_not_allowed')
  }

  assertPublicSidecarPath(parsedUrl.pathname)

  const isAllowed = allowlist.some((entry) => {
    const normalizedEntry = normalizeAllowlistEntry(entry)
    const portMatches = (normalizedEntry.port ?? '') === parsedUrl.port
    const pathMatches =
      normalizedEntry.pathPrefix === '/' || parsedUrl.pathname === normalizedEntry.pathPrefix || parsedUrl.pathname.startsWith(`${normalizedEntry.pathPrefix}/`)

    return normalizedEntry.protocol === parsedUrl.protocol && normalizedEntry.hostname === hostname && portMatches && pathMatches
  })

  if (!isAllowed) {
    throw new Error('cliproxy_sidecar_authorization_url_not_allowed')
  }
}

function parseAuthorizationUrl(authorizationUrl: string): URL {
  try {
    return new URL(authorizationUrl)
  } catch {
    throw new Error('cliproxy_sidecar_authorization_url_not_allowed')
  }
}

function normalizeConfig(config: CLIProxySidecarConfig): CLIProxySidecarConfig {
  const allowHttp = config.allowHttp === true

  return Object.freeze({
    baseUrl: normalizeBaseUrl(config.baseUrl, allowHttp),
    timeoutMs: normalizeTimeoutMs(config.timeoutMs),
    authorizationUrlAllowlist: Object.freeze(config.authorizationUrlAllowlist.map((entry) => normalizeAllowlistEntry(entry))),
    ...(config.bearerToken ? { bearerToken: normalizeBearerToken(config.bearerToken) } : {}),
    ...(config.managementBaseUrl ? { managementBaseUrl: normalizeBaseUrl(config.managementBaseUrl, allowHttp) } : {}),
    ...(config.managementBearerToken ? { managementBearerToken: normalizeBearerToken(config.managementBearerToken) } : {}),
    ...(config.streamingBaseUrl ? { streamingBaseUrl: normalizeBaseUrl(config.streamingBaseUrl, allowHttp) } : {}),
    ...(config.streamingBearerToken ? { streamingBearerToken: normalizeBearerToken(config.streamingBearerToken) } : {}),
    ...(allowHttp ? { allowHttp: true } : {}),
  })
}

function normalizeBearerToken(bearerToken: string): string {
  if (/[\r\n]/.test(bearerToken)) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  return bearerToken
}

function normalizeTimeoutMs(timeoutMs: number): number {
  if (!Number.isInteger(timeoutMs) || !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > maxPlatformTimeoutMs) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  return timeoutMs
}

function normalizeBaseUrl(baseUrl: string, allowHttp: boolean): string {
  const parsedUrl = new URL(baseUrl)

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  if (parsedUrl.protocol === 'http:' && !allowHttp && !isLocalHttpHostname(parsedUrl.hostname) && !isCpaRouterHttpHostname(parsedUrl.hostname)) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  parsedUrl.pathname = ''

  return parsedUrl.toString().replace(/\/$/, '')
}

function isLocalHttpHostname(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()

  return normalizedHostname === 'localhost' || normalizedHostname === '127.0.0.1' || normalizedHostname === '[::1]' || normalizedHostname === '::1'
}

function isCpaRouterHttpHostname(hostname: string): boolean {
  return hostname.toLowerCase() === 'cpa-router'
}

function normalizeAllowlistEntry(entry: AuthorizationUrlAllowlistEntry): AuthorizationUrlAllowlistEntry {
  const normalizedProtocol = normalizeAllowlistProtocol(entry.protocol)
  const normalizedHostname = normalizeAllowlistHostname(entry.hostname)
  const normalizedPathPrefix = normalizeAllowlistPathPrefix(entry.pathPrefix)

  assertPublicSidecarPath(normalizedPathPrefix)

  if (normalizedProtocol === 'http:' && !isLocalHttpHostname(normalizedHostname)) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  const normalizedPort = normalizeAllowlistPort(normalizedProtocol, entry.port)

  return Object.freeze({
    protocol: normalizedProtocol,
    hostname: normalizedHostname,
    ...(normalizedPort ? { port: normalizedPort } : {}),
    pathPrefix: normalizedPathPrefix.replace(/\/$/, '') || '/',
  })
}

function normalizeAllowlistProtocol(protocol: string): AuthorizationUrlAllowlistEntry['protocol'] {
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  return protocol
}

function normalizeAllowlistHostname(hostname: string): string {
  const normalizedHostname = hostname.trim().toLowerCase()

  if (!normalizedHostname) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  if (normalizedHostname === '::1') {
    return '[::1]'
  }

  try {
    const parsedHostname = new URL(`https://${normalizedHostname}`)

    if (parsedHostname.hostname !== normalizedHostname || parsedHostname.port || parsedHostname.pathname !== '/') {
      throw new Error('cliproxy_sidecar_config_invalid')
    }
  } catch {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  return normalizedHostname
}

function normalizeAllowlistPathPrefix(pathPrefix: string): string {
  if (pathPrefix.trim() !== pathPrefix) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  const normalizedPathPrefix = pathPrefix.startsWith('/') ? pathPrefix : `/${pathPrefix}`

  if (normalizedPathPrefix.includes('?') || normalizedPathPrefix.includes('#')) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  return normalizedPathPrefix
}

function normalizeAllowlistPort(protocol: AuthorizationUrlAllowlistEntry['protocol'], port: AuthorizationUrlAllowlistEntry['port']): string | undefined {
  const normalizedPort = port?.trim()

  if (!normalizedPort) {
    return undefined
  }

  if (!/^[1-9]\d{0,4}$/.test(normalizedPort)) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  const portNumber = Number(normalizedPort)
  if (portNumber < 1 || portNumber > 65535) {
    throw new Error('cliproxy_sidecar_config_invalid')
  }

  if ((protocol === 'https:' && portNumber === 443) || (protocol === 'http:' && portNumber === 80)) {
    return undefined
  }

  return normalizedPort
}
