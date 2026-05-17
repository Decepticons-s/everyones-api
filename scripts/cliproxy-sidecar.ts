/**
 * CLIProxy Sidecar Bridge
 *
 * Bridges the everyones-api supplier connector protocol to a local CLIProxyAPI
 * instance, driving real provider OAuth through the CLIProxyAPI Management API.
 *
 * Run this alongside CLIProxyAPI for local development and smoke testing.
 *
 * Usage:
 *   npx tsx scripts/cliproxy-sidecar.ts
 *
 * Environment variables:
 *   SIDECAR_PORT             Port to listen on (default: 9090)
 *   CLIPROXY_BASE_URL        CLIProxyAPI base URL (default: http://localhost:8317)
 *   CLIPROXY_API_KEY         CLIProxyAPI API key (for /v1 inference)
 *   CLIPROXY_MANAGEMENT_KEY  CLIProxyAPI Management API plaintext key (for OAuth)
 *   SIDECAR_BEARER_TOKEN     Optional bearer token required for sidecar requests
 *
 * OAuth callback constraint: CLIProxyAPI completes the OAuth redirect on its own
 * machine (localhost callback forwarder). The supplier must therefore authorize
 * from a browser on the same host as CLIProxyAPI. Fine for local/single-host VPS
 * MVP; not a multi-tenant SaaS topology.
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const SIDECAR_PORT = Number(process.env.SIDECAR_PORT ?? '9090')
const CLIPROXY_BASE_URL = (process.env.CLIPROXY_BASE_URL ?? 'http://localhost:8317').replace(/\/$/, '')
const CLIPROXY_API_KEY = process.env.CLIPROXY_API_KEY ?? ''
const CLIPROXY_MANAGEMENT_KEY = (process.env.CLIPROXY_MANAGEMENT_KEY ?? '').trim()
const SIDECAR_BEARER_TOKEN = (process.env.SIDECAR_BEARER_TOKEN ?? '').trim()

const MANAGEMENT_BASE = `${CLIPROXY_BASE_URL}/v0/management`
const SESSION_TTL_MS = 10 * 60 * 1000
const UPSTREAM_TIMEOUT_MS = 15_000

type SupplierProvider = 'openai' | 'anthropic' | 'gemini'

interface ProviderBinding {
  /** Management API path that mints the OAuth authorization URL. */
  readonly authUrlPath: string
  /** Substrings used to match a CLIProxyAPI auth-file `provider` value. */
  readonly authFileProviderMatches: readonly string[]
}

const PROVIDER_BINDINGS: Readonly<Record<SupplierProvider, ProviderBinding>> = {
  openai: { authUrlPath: 'codex-auth-url', authFileProviderMatches: ['codex', 'openai'] },
  anthropic: { authUrlPath: 'anthropic-auth-url', authFileProviderMatches: ['claude', 'anthropic'] },
  gemini: { authUrlPath: 'gemini-cli-auth-url', authFileProviderMatches: ['gemini'] },
}

interface AuthFile {
  /** Auth-file name, e.g. `codex-foo@bar.com-plus-cpa.json`. */
  readonly name: string
  readonly provider: string
  readonly email: string
  readonly planType: string
  readonly disabled: boolean
  readonly status: string
  readonly lastRefresh: string | null
  readonly updatedAt: string | null
}

interface PendingSession {
  readonly supplierUserId: string
  readonly provider: SupplierProvider
  readonly state: string
  /** Auth-file names that already existed when the OAuth flow started. */
  readonly knownFileNames: ReadonlySet<string>
  readonly createdAt: number
}

// In-memory OAuth sessions keyed by CLIProxyAPI OAuth `state`.
const pendingSessions = new Map<string, PendingSession>()

function isSupplierProvider(value: unknown): value is SupplierProvider {
  return value === 'openai' || value === 'anthropic' || value === 'gemini'
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []
    request.on('data', (chunk: Uint8Array) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.statusCode = statusCode
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

function prunePendingSessions(): void {
  const now = Date.now()
  for (const [state, session] of pendingSessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      pendingSessions.delete(state)
    }
  }
}

async function managementFetch(path: string): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)

  try {
    return await fetch(`${MANAGEMENT_BASE}${path}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${CLIPROXY_MANAGEMENT_KEY}`, accept: 'application/json' },
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}

function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null
  }

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function normalizeAuthFile(raw: Record<string, unknown>): AuthFile | null {
  // CLIProxyAPI returns the auth-file name in `id`; `name` is not always set.
  const name = (asString(raw.id) || asString(raw.name)).trim()
  if (!name) {
    return null
  }

  const idToken = raw.id_token && typeof raw.id_token === 'object' ? (raw.id_token as Record<string, unknown>) : {}

  return {
    name,
    provider: asString(raw.provider).toLowerCase(),
    email: asString(raw.email) || asString(raw.account),
    planType: asString(idToken.plan_type) || asString(raw.account_type),
    disabled: raw.disabled === true || raw.unavailable === true,
    status: asString(raw.status).toLowerCase(),
    lastRefresh: toIsoOrNull(raw.last_refresh) ?? toIsoOrNull(raw.modtime),
    updatedAt: toIsoOrNull(raw.modtime) ?? toIsoOrNull(raw.updated_at) ?? toIsoOrNull(raw.created_at),
  }
}

async function listAuthFiles(): Promise<readonly AuthFile[]> {
  const response = await managementFetch('/auth-files')
  if (!response.ok) {
    throw new Error(`auth_files_failed_${response.status}`)
  }

  const payload: unknown = await response.json()
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { files?: unknown })?.files)
      ? (payload as { files: unknown[] }).files
      : []

  const files: AuthFile[] = []
  for (const entry of rawList) {
    if (entry && typeof entry === 'object') {
      const normalized = normalizeAuthFile(entry as Record<string, unknown>)
      if (normalized) {
        files.push(normalized)
      }
    }
  }

  return files
}

function authFileMatchesProvider(file: AuthFile, provider: SupplierProvider): boolean {
  const matches = PROVIDER_BINDINGS[provider].authFileProviderMatches
  return matches.some((needle) => file.provider.includes(needle) || file.name.toLowerCase().includes(needle))
}

function healthStateForAuthFile(file: AuthFile): 'healthy' | 'degraded' | 'unhealthy' {
  if (file.disabled || file.status === 'error' || file.status === 'failed') {
    return 'unhealthy'
  }
  if (file.status === 'degraded' || file.status === 'expiring') {
    return 'degraded'
  }
  return 'healthy'
}

async function listInferenceModels(): Promise<readonly string[]> {
  if (!CLIPROXY_API_KEY) {
    return []
  }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
    let response: Response
    try {
      response = await fetch(`${CLIPROXY_BASE_URL}/v1/models`, {
        headers: { authorization: `Bearer ${CLIPROXY_API_KEY}` },
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timeout)
    }

    if (!response.ok) {
      return []
    }

    const payload = (await response.json()) as { data?: Array<{ id?: unknown }> }
    return (payload.data ?? [])
      .map((model) => (typeof model.id === 'string' ? model.id : ''))
      .filter((id): id is string => id.length > 0)
  } catch {
    return []
  }
}

async function handleStartConnection(response: ServerResponse, body: string): Promise<void> {
  if (!CLIPROXY_MANAGEMENT_KEY) {
    sendJson(response, 503, { error: 'management_key_not_configured' })
    return
  }

  let parsed: { supplierUserId?: unknown; provider?: unknown }
  try {
    parsed = JSON.parse(body) as { supplierUserId?: unknown; provider?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  if (typeof parsed.supplierUserId !== 'string' || !isSupplierProvider(parsed.provider)) {
    sendJson(response, 400, { error: 'invalid_request' })
    return
  }

  const provider = parsed.provider
  const supplierUserId = parsed.supplierUserId

  let knownFileNames: ReadonlySet<string>
  let authUrlResponse: Response
  try {
    knownFileNames = new Set((await listAuthFiles()).map((file) => file.name))
    authUrlResponse = await managementFetch(`/${PROVIDER_BINDINGS[provider].authUrlPath}?is_webui=true`)
  } catch {
    sendJson(response, 502, { error: 'cliproxy_management_unreachable' })
    return
  }

  if (!authUrlResponse.ok) {
    sendJson(response, 502, { error: 'cliproxy_auth_url_failed', upstreamStatus: authUrlResponse.status })
    return
  }

  let authUrlBody: { status?: unknown; url?: unknown; state?: unknown }
  try {
    authUrlBody = (await authUrlResponse.json()) as { status?: unknown; url?: unknown; state?: unknown }
  } catch {
    sendJson(response, 502, { error: 'cliproxy_auth_url_invalid' })
    return
  }

  if (typeof authUrlBody.url !== 'string' || typeof authUrlBody.state !== 'string') {
    sendJson(response, 502, { error: 'cliproxy_auth_url_invalid' })
    return
  }

  prunePendingSessions()
  pendingSessions.set(authUrlBody.state, {
    supplierUserId,
    provider,
    state: authUrlBody.state,
    knownFileNames,
    createdAt: Date.now(),
  })

  sendJson(response, 200, {
    authorizationUrl: authUrlBody.url,
    connectorSessionRef: authUrlBody.state,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  })
}

const COMPLETE_POLL_ATTEMPTS = 4
const COMPLETE_POLL_INTERVAL_MS = 900

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Briefly polls the OAuth status so a single completeConnection call can catch
 * an authorization that finished moments earlier. Bounded well under the
 * platform connector's request timeout.
 */
async function pollAuthStatus(state: string): Promise<'ok' | 'wait' | 'error' | 'unreachable'> {
  for (let attempt = 0; attempt < COMPLETE_POLL_ATTEMPTS; attempt += 1) {
    const statusResponse = await managementFetch(`/get-auth-status?state=${encodeURIComponent(state)}`)
    if (!statusResponse.ok) {
      return 'unreachable'
    }

    const statusBody = (await statusResponse.json()) as { status?: unknown }
    if (statusBody.status === 'ok') {
      return 'ok'
    }
    if (statusBody.status === 'error') {
      return 'error'
    }

    if (attempt < COMPLETE_POLL_ATTEMPTS - 1) {
      await delay(COMPLETE_POLL_INTERVAL_MS)
    }
  }

  return 'wait'
}

function pickNewlyConnectedAuthFile(files: readonly AuthFile[], session: PendingSession): AuthFile | null {
  const candidates = files
    .filter((file) => !session.knownFileNames.has(file.name) && authFileMatchesProvider(file, session.provider))
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))

  return candidates[0] ?? null
}

async function handleCompleteConnection(response: ServerResponse, body: string): Promise<void> {
  if (!CLIPROXY_MANAGEMENT_KEY) {
    sendJson(response, 503, { error: 'management_key_not_configured' })
    return
  }

  let parsed: { supplierUserId?: unknown; provider?: unknown; connectorSessionRef?: unknown }
  try {
    parsed = JSON.parse(body) as { supplierUserId?: unknown; provider?: unknown; connectorSessionRef?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  const sessionRef = typeof parsed.connectorSessionRef === 'string' ? parsed.connectorSessionRef : null
  const session = sessionRef ? pendingSessions.get(sessionRef) : null

  if (!session || session.supplierUserId !== parsed.supplierUserId || session.provider !== parsed.provider) {
    sendJson(response, 422, { status: 'failed', reason: 'completion_not_completed' })
    return
  }

  let authStatus: 'ok' | 'wait' | 'error' | 'unreachable'
  try {
    authStatus = await pollAuthStatus(session.state)
  } catch {
    sendJson(response, 502, { error: 'cliproxy_management_unreachable' })
    return
  }

  // `wait` (still in progress) and `error` (failed) are both surfaced as the
  // platform's explicit business failure: the OAuth flow has not completed.
  if (authStatus !== 'ok') {
    sendJson(response, 422, { status: 'failed', reason: 'completion_not_completed' })
    return
  }

  let newFile: AuthFile | null
  try {
    newFile = pickNewlyConnectedAuthFile(await listAuthFiles(), session)
  } catch {
    sendJson(response, 502, { error: 'cliproxy_management_unreachable' })
    return
  }

  if (!newFile) {
    sendJson(response, 422, { status: 'failed', reason: 'completion_not_completed' })
    return
  }

  pendingSessions.delete(session.state)

  const accountLabel = newFile.email
    ? `${newFile.email}${newFile.planType ? ` (${newFile.planType})` : ''}`
    : newFile.name

  sendJson(response, 200, {
    connectorAccountRef: newFile.name,
    encryptedCredentialRef: `cpa-authfile:${newFile.name}`,
    accountLabel,
    connectedAt: new Date().toISOString(),
    planTier: newFile.planType ? newFile.planType.toLowerCase() : null,
  })
}

async function handleRefreshHealth(response: ServerResponse, body: string): Promise<void> {
  if (!CLIPROXY_MANAGEMENT_KEY) {
    sendJson(response, 503, { error: 'management_key_not_configured' })
    return
  }

  let parsed: { connectorAccountRef?: unknown }
  try {
    parsed = JSON.parse(body) as { connectorAccountRef?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  const accountRef = typeof parsed.connectorAccountRef === 'string' ? parsed.connectorAccountRef : null
  if (!accountRef) {
    sendJson(response, 400, { error: 'invalid_request' })
    return
  }

  let file: AuthFile | undefined
  try {
    file = (await listAuthFiles()).find((entry) => entry.name === accountRef)
  } catch {
    sendJson(response, 502, { error: 'cliproxy_management_unreachable' })
    return
  }

  if (!file) {
    sendJson(response, 404, { error: 'account_not_found' })
    return
  }

  sendJson(response, 200, {
    status: 'checked',
    healthState: healthStateForAuthFile(file),
    supportedModels: await listInferenceModels(),
    checkedAt: new Date().toISOString(),
    lastTokenRefreshAt: file.lastRefresh,
    cooldownUntil: null,
  })
}

async function handleStreamingRequest(response: ServerResponse, body: string): Promise<void> {
  let parsed: { connectorAccountRef?: unknown; model?: unknown; messages?: unknown; stream?: unknown }
  try {
    parsed = JSON.parse(body) as { connectorAccountRef?: unknown; model?: unknown; messages?: unknown; stream?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  if (
    typeof parsed.connectorAccountRef !== 'string'
    || typeof parsed.model !== 'string'
    || !Array.isArray(parsed.messages)
    || parsed.stream !== true
  ) {
    sendJson(response, 400, { error: 'invalid_request' })
    return
  }

  let cliproxyResponse: Response
  try {
    cliproxyResponse = await fetch(`${CLIPROXY_BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${CLIPROXY_API_KEY}`,
      },
      body: JSON.stringify({
        model: parsed.model,
        messages: parsed.messages,
        stream: true,
        stream_options: { include_usage: true },
      }),
    })
  } catch {
    sendJson(response, 502, { error: 'upstream_unreachable' })
    return
  }

  if (!cliproxyResponse.ok) {
    sendJson(response, 502, { error: 'upstream_failed', upstreamStatus: cliproxyResponse.status })
    return
  }

  response.statusCode = 200
  response.setHeader('content-type', 'application/x-ndjson; charset=utf-8')

  const reader = cliproxyResponse.body?.getReader()
  if (!reader) {
    response.end()
    return
  }

  const decoder = new TextDecoder()
  let buffered = ''
  let firstTokenSent = false

  function emitLine(event: object): void {
    response.write(`${JSON.stringify(event)}\n`)
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffered += decoder.decode(value, { stream: true })
      const lines = buffered.split('\n')
      buffered = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data: ')) continue

        const data = trimmed.slice(6)
        if (data === '[DONE]') {
          emitLine({ type: 'completed', occurredAt: new Date().toISOString() })
          response.end()
          return
        }

        try {
          const chunk = JSON.parse(data) as {
            id?: string
            choices?: Array<{ delta?: { content?: string } }>
            usage?: { prompt_tokens?: number; completion_tokens?: number }
          }

          const now = new Date().toISOString()

          if (!firstTokenSent) {
            firstTokenSent = true
            emitLine({ type: 'first_token', occurredAt: now, upstreamRequestId: chunk.id ?? randomUUID() })
          }

          const delta = chunk.choices?.[0]?.delta?.content
          if (delta) {
            emitLine({ type: 'chunk', occurredAt: now, delta })
          }

          if (chunk.usage) {
            const inputTokens = chunk.usage.prompt_tokens ?? 0
            const outputTokens = chunk.usage.completion_tokens ?? 0
            emitLine({
              type: 'usage_received',
              occurredAt: now,
              usage: { inputTokens, outputTokens, billableUnits: inputTokens + outputTokens },
            })
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }

  if (!response.writableEnded) {
    emitLine({ type: 'completed', occurredAt: new Date().toISOString() })
    response.end()
  }
}

const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
  if (SIDECAR_BEARER_TOKEN) {
    const authHeader = (request.headers.authorization ?? '').trim()
    if (!authHeader.startsWith('Bearer ') || authHeader.slice(7) !== SIDECAR_BEARER_TOKEN) {
      sendJson(response, 401, { error: 'unauthorized' })
      return
    }
  }

  if (request.method !== 'POST') {
    sendJson(response, 405, { error: 'method_not_allowed' })
    return
  }

  let body: string
  try {
    body = await readBody(request)
  } catch {
    sendJson(response, 400, { error: 'read_error' })
    return
  }

  try {
    if (request.url === '/supplier-connections/start') {
      await handleStartConnection(response, body)
    } else if (request.url === '/supplier-connections/complete') {
      await handleCompleteConnection(response, body)
    } else if (request.url === '/supplier-accounts/refresh-health') {
      await handleRefreshHealth(response, body)
    } else if (request.url === '/supplier-chat/completions/stream') {
      await handleStreamingRequest(response, body)
    } else {
      sendJson(response, 404, { error: 'not_found' })
    }
  } catch {
    if (!response.headersSent) {
      sendJson(response, 500, { error: 'sidecar_internal_error' })
    } else if (!response.writableEnded) {
      response.end()
    }
  }
})

server.listen(SIDECAR_PORT, '127.0.0.1', () => {
  console.log(`\nCLIProxy Sidecar Bridge running on http://127.0.0.1:${SIDECAR_PORT}`)
  console.log(`Bridging to CLIProxyAPI at: ${CLIPROXY_BASE_URL}`)
  console.log(`Management API: ${MANAGEMENT_BASE} ${CLIPROXY_MANAGEMENT_KEY ? '(key configured)' : '(KEY MISSING - OAuth disabled)'}`)
  console.log('\nEndpoints:')
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-connections/start`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-connections/complete`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-accounts/refresh-health`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-chat/completions/stream`)
  console.log()
})
