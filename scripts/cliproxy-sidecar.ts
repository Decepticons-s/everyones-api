/**
 * CLIProxy Sidecar Bridge
 *
 * Bridges the everyones-api supplier connector protocol to a local CLIProxyAPI instance.
 * Run this alongside CLIProxyAPI for local development and smoke testing.
 *
 * Usage:
 *   npx tsx scripts/cliproxy-sidecar.ts
 *
 * Environment variables:
 *   SIDECAR_PORT           Port to listen on (default: 9090)
 *   CLIPROXY_BASE_URL      CLIProxyAPI base URL (default: http://localhost:8317)
 *   CLIPROXY_API_KEY       CLIProxyAPI API key
 *   SIDECAR_BEARER_TOKEN   Optional bearer token required for sidecar requests
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const SIDECAR_PORT = Number(process.env.SIDECAR_PORT ?? '9090')
const CLIPROXY_BASE_URL = (process.env.CLIPROXY_BASE_URL ?? 'http://localhost:8317').replace(/\/$/, '')
const CLIPROXY_API_KEY = process.env.CLIPROXY_API_KEY ?? 'sk-3b4def4aa49b38343b187f3b77044b0dad2276d4d8d03cc684bd020e629f6b22'
const SIDECAR_BEARER_TOKEN = (process.env.SIDECAR_BEARER_TOKEN ?? '').trim()

interface CpaAccount {
  readonly email: string
  readonly accountId: string
  readonly planType: string
  readonly expiredAt: string
  readonly disabled: boolean
  readonly lastRefreshAt: string
}

// Pre-loaded CPA accounts from CLIProxyAPI auth dir (~/.cli-proxy-api)
const KNOWN_ACCOUNTS: ReadonlyMap<string, CpaAccount> = new Map([
  [
    'cpa:d31094ae-0c4d-4021-87a1-e6d4edf82373',
    {
      email: 'ChristopherJimenez6057@outlook.com',
      accountId: 'd31094ae-0c4d-4021-87a1-e6d4edf82373',
      planType: 'plus',
      expiredAt: '2026-05-22T04:10:57Z',
      disabled: false,
      lastRefreshAt: '2026-05-12T04:46:29Z',
    },
  ],
  [
    'cpa:ae07ba3b-f51f-4ef3-ad8b-673d1831fe48',
    {
      email: 'ChristineCastro9245Ol4@outlook.com',
      accountId: 'ae07ba3b-f51f-4ef3-ad8b-673d1831fe48',
      planType: 'plus',
      expiredAt: '2026-05-22T04:10:55Z',
      disabled: false,
      lastRefreshAt: '2026-05-12T04:46:29Z',
    },
  ],
])

// In-memory OAuth sessions: sessionId → { supplierUserId, provider, accountRef }
const pendingSessions = new Map<string, { supplierUserId: string; provider: string; accountRef: string }>()

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []
    request.on('data', (chunk: Uint8Array) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  const json = JSON.stringify(body)
  response.statusCode = statusCode
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(json)
}

function pickFirstHealthyAccount(): [string, CpaAccount] | null {
  for (const [ref, account] of KNOWN_ACCOUNTS) {
    if (!account.disabled && new Date(account.expiredAt).getTime() > Date.now()) {
      return [ref, account]
    }
  }
  return null
}

function getHealthState(account: CpaAccount): 'healthy' | 'degraded' | 'unhealthy' {
  if (account.disabled) return 'unhealthy'
  const expiryMs = new Date(account.expiredAt).getTime()
  if (expiryMs <= Date.now()) return 'unhealthy'
  if (expiryMs <= Date.now() + 24 * 60 * 60 * 1000) return 'degraded'
  return 'healthy'
}

async function handleStartConnection(response: ServerResponse, body: string): Promise<void> {
  let parsed: { supplierUserId?: unknown; provider?: unknown }
  try {
    parsed = JSON.parse(body) as { supplierUserId?: unknown; provider?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  if (typeof parsed.supplierUserId !== 'string' || parsed.provider !== 'openai') {
    sendJson(response, 400, { error: 'invalid_request' })
    return
  }

  const picked = pickFirstHealthyAccount()
  if (!picked) {
    sendJson(response, 503, { error: 'no_accounts_available' })
    return
  }

  const [accountRef] = picked
  const sessionId = randomUUID()
  pendingSessions.set(sessionId, { supplierUserId: parsed.supplierUserId, provider: 'openai', accountRef })

  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  const authorizationUrl = `http://localhost:${SIDECAR_PORT}/oauth/callback?session=${sessionId}`

  sendJson(response, 200, { authorizationUrl, connectorSessionRef: sessionId, expiresAt })
}

async function handleCompleteConnection(response: ServerResponse, body: string): Promise<void> {
  let parsed: { supplierUserId?: unknown; provider?: unknown; connectorSessionRef?: unknown }
  try {
    parsed = JSON.parse(body) as { supplierUserId?: unknown; provider?: unknown; connectorSessionRef?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  const sessionRef = typeof parsed.connectorSessionRef === 'string' ? parsed.connectorSessionRef : null
  const session = sessionRef ? pendingSessions.get(sessionRef) : null

  if (!session) {
    sendJson(response, 422, { status: 'failed', reason: 'completion_not_completed' })
    return
  }

  const account = KNOWN_ACCOUNTS.get(session.accountRef)
  if (!account) {
    sendJson(response, 422, { status: 'failed', reason: 'completion_not_completed' })
    return
  }

  pendingSessions.delete(sessionRef!)

  sendJson(response, 200, {
    connectorAccountRef: session.accountRef,
    encryptedCredentialRef: `enc:${session.accountRef}`,
    accountLabel: `${account.email} (${account.planType})`,
    connectedAt: new Date().toISOString(),
  })
}

async function handleRefreshHealth(response: ServerResponse, body: string): Promise<void> {
  let parsed: { connectorAccountRef?: unknown }
  try {
    parsed = JSON.parse(body) as { connectorAccountRef?: unknown }
  } catch {
    sendJson(response, 400, { error: 'invalid_json' })
    return
  }

  const accountRef = typeof parsed.connectorAccountRef === 'string' ? parsed.connectorAccountRef : null
  const account = accountRef ? KNOWN_ACCOUNTS.get(accountRef) : null

  if (!account) {
    sendJson(response, 404, { error: 'account_not_found' })
    return
  }

  sendJson(response, 200, {
    status: 'checked',
    healthState: getHealthState(account),
    supportedModels: ['gpt-5.4', 'gpt-5.5'],
    checkedAt: new Date().toISOString(),
    lastTokenRefreshAt: account.lastRefreshAt,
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

  // Emit completed if upstream didn't send [DONE]
  if (!response.writableEnded) {
    emitLine({ type: 'completed', occurredAt: new Date().toISOString() })
    response.end()
  }
}

const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
  // Bearer token auth check
  if (SIDECAR_BEARER_TOKEN) {
    const authHeader = (request.headers.authorization ?? '').trim()
    if (!authHeader.startsWith('Bearer ') || authHeader.slice(7) !== SIDECAR_BEARER_TOKEN) {
      sendJson(response, 401, { error: 'unauthorized' })
      return
    }
  }

  // OAuth callback (GET, for browser redirect after user authorizes)
  if (request.method === 'GET' && request.url?.startsWith('/oauth/callback')) {
    response.statusCode = 200
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<html><body><h1>Account connected</h1><p>You can close this window and return to the app.</p></body></html>')
    return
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
})

server.listen(SIDECAR_PORT, '127.0.0.1', () => {
  console.log(`\nCLIProxy Sidecar Bridge running on http://127.0.0.1:${SIDECAR_PORT}`)
  console.log(`Bridging to CLIProxyAPI at: ${CLIPROXY_BASE_URL}`)
  console.log('\nLoaded accounts:')
  for (const [ref, account] of KNOWN_ACCOUNTS) {
    const health = getHealthState(account)
    console.log(`  ${ref} → ${account.email} [${health}]`)
  }
  console.log('\nEndpoints:')
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-connections/start`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-connections/complete`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-accounts/refresh-health`)
  console.log(`  POST http://127.0.0.1:${SIDECAR_PORT}/supplier-chat/completions/stream`)
  console.log('\nFor smoke tests, set:')
  console.log(`  CLIPROXY_SIDECAR_BASE_URL=http://localhost:${SIDECAR_PORT}`)
  console.log(`  CLIPROXY_AUTHORIZATION_URL_ALLOWLIST=http://localhost:${SIDECAR_PORT}`)
  console.log(`  CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF=cpa:d31094ae-0c4d-4021-87a1-e6d4edf82373`)
  console.log(`  CLIPROXY_SIDECAR_SUPPLIER_ACCOUNT_ID=<db-uuid-of-supplier-account>`)
  console.log(`  CLIPROXY_SIDECAR_STREAM_MODEL=gpt-5.4`)
  console.log()
})
