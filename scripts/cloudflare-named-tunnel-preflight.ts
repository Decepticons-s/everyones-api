import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { loadEnvConfig } from '@next/env'

type TunnelPreflightCheck =
  | Readonly<{ name: 'cloudflared-cli'; status: 'ok' | 'blocked'; version?: string }>
  | Readonly<{ name: 'cloudflared-auth'; status: 'ok' | 'blocked'; reason?: 'missing-origin-cert' | 'command-failed' }>
  | Readonly<{ name: 'cpa-router-local-health'; status: 'ok' | 'blocked'; httpStatus?: number }>
  | Readonly<{ name: 'named-tunnel'; status: 'ok' | 'blocked' | 'skipped'; tunnelName?: string }>
  | Readonly<{ name: 'named-tunnel-public-health'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>
  | Readonly<{ name: 'named-tunnel-protected-endpoints'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>
  | Readonly<{ name: 'named-tunnel-public-inference'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>

export type CloudflareNamedTunnelPreflightResult = Readonly<{
  status: 'ready' | 'blocked'
  checks: readonly TunnelPreflightCheck[]
  nextSteps: readonly string[]
}>

export type CloudflareNamedTunnelPreflightCommandRunner = (command: string, args: readonly string[]) => Promise<string>

type CloudflareNamedTunnelPreflightDependencies = Readonly<{
  env?: Readonly<Record<string, string | undefined>>
  runCommand?: CloudflareNamedTunnelPreflightCommandRunner
  fetch?: typeof fetch
}>

const execFileAsync = promisify(execFile)
const REQUEST_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BODY_BYTES = 64 * 1024
const PUBLIC_INFERENCE_PROBE_MODEL = 'gpt-5.5'

export async function runCloudflareNamedTunnelPreflight(
  dependencies: CloudflareNamedTunnelPreflightDependencies = {},
): Promise<CloudflareNamedTunnelPreflightResult> {
  const env = dependencies.env ?? process.env
  const runCommand = dependencies.runCommand ?? runCommandDefault
  const fetchImplementation = dependencies.fetch ?? fetch
  const cpaRouterLocalUrl = normalizeOrigin(env.CPA_ROUTER_LOCAL_URL ?? 'http://127.0.0.1:8080')
  const tunnelName = readOptionalValue(env.CPA_ROUTER_NAMED_TUNNEL_NAME)
  const publicTunnelBaseUrl = readPublicTunnelBaseUrl(env.CPA_ROUTER_NAMED_TUNNEL_HOSTNAME)
  const checks: TunnelPreflightCheck[] = []

  const cliVersion = await runCommand('cloudflared', ['--version']).catch(() => null)
  checks.push(
    cliVersion === null
      ? Object.freeze({ name: 'cloudflared-cli' as const, status: 'blocked' as const })
      : Object.freeze({ name: 'cloudflared-cli' as const, status: 'ok' as const, version: sanitizeSingleLine(cliVersion) }),
  )

  const tunnelListResult = cliVersion === null ? null : await readTunnelList(runCommand)
  checks.push(checkCloudflaredAuth(tunnelListResult))
  checks.push(await checkLocalCpaRouter(fetchImplementation, cpaRouterLocalUrl))
  checks.push(checkNamedTunnel(tunnelName, readTunnelListOutput(tunnelListResult)))
  checks.push(...(await checkPublicNamedTunnel(fetchImplementation, publicTunnelBaseUrl)))

  const blockedChecks = checks.filter((check) => check.status === 'blocked')

  return Object.freeze({
    status: blockedChecks.length === 0 ? 'ready' : 'blocked',
    checks: Object.freeze(checks),
    nextSteps: Object.freeze(createNextSteps(checks, tunnelName, publicTunnelBaseUrl)),
  })
}

export function serializeCloudflareNamedTunnelPreflightResult(result: CloudflareNamedTunnelPreflightResult): string {
  return JSON.stringify(result, null, 2)
}

async function readTunnelList(runCommand: CloudflareNamedTunnelPreflightCommandRunner): Promise<Readonly<{ output: string } | { error: Error }>> {
  try {
    return Object.freeze({ output: await runCommand('cloudflared', ['tunnel', 'list']) })
  } catch (error) {
    return Object.freeze({ error: error instanceof Error ? error : new Error('cloudflared tunnel list failed') })
  }
}

function checkCloudflaredAuth(tunnelListResult: Readonly<{ output: string } | { error: Error }> | null): TunnelPreflightCheck {
  if (tunnelListResult === null) {
    return Object.freeze({ name: 'cloudflared-auth' as const, status: 'blocked' as const, reason: 'command-failed' as const })
  }
  if ('output' in tunnelListResult) {
    return Object.freeze({ name: 'cloudflared-auth' as const, status: 'ok' as const })
  }

  const message = tunnelListResult.error.message.toLowerCase()
  return Object.freeze({
    name: 'cloudflared-auth' as const,
    status: 'blocked' as const,
    reason: message.includes('origin certificate') || message.includes('cert.pem') ? 'missing-origin-cert' as const : 'command-failed' as const,
  })
}

function readTunnelListOutput(tunnelListResult: Readonly<{ output: string } | { error: Error }> | null): string | null {
  return tunnelListResult !== null && 'output' in tunnelListResult ? tunnelListResult.output : null
}

async function checkLocalCpaRouter(fetchImplementation: typeof fetch, cpaRouterLocalUrl: string): Promise<TunnelPreflightCheck> {
  const health = await getPublicStatus(fetchImplementation, `${cpaRouterLocalUrl}/health`)

  return Object.freeze({
    name: 'cpa-router-local-health' as const,
    status: health.httpStatus === 200 && health.ok === true && health.service === 'cpa-router' ? 'ok' as const : 'blocked' as const,
    httpStatus: health.httpStatus,
  })
}

function checkNamedTunnel(tunnelName: string | null, tunnelListOutput: string | null): TunnelPreflightCheck {
  if (tunnelName === null) {
    return Object.freeze({ name: 'named-tunnel' as const, status: 'skipped' as const })
  }
  if (tunnelListOutput === null) {
    return Object.freeze({ name: 'named-tunnel' as const, status: 'blocked' as const, tunnelName })
  }

  return Object.freeze({
    name: 'named-tunnel' as const,
    status: tunnelListOutput.includes(tunnelName) ? 'ok' as const : 'blocked' as const,
    tunnelName,
  })
}

async function checkPublicNamedTunnel(fetchImplementation: typeof fetch, publicTunnelBaseUrl: string | null): Promise<readonly TunnelPreflightCheck[]> {
  if (publicTunnelBaseUrl === null) {
    return Object.freeze([
      Object.freeze({ name: 'named-tunnel-public-health' as const, status: 'skipped' as const }),
      Object.freeze({ name: 'named-tunnel-protected-endpoints' as const, status: 'skipped' as const }),
      Object.freeze({ name: 'named-tunnel-public-inference' as const, status: 'skipped' as const }),
    ])
  }

  const health = await getPublicStatus(fetchImplementation, `${publicTunnelBaseUrl}/health`)
  const protectedResponse = await request(fetchImplementation, `${publicTunnelBaseUrl}/supplier-accounts/refresh-health`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: '{}',
  }).catch(() => new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } }))
  const publicInferenceResponse = await request(fetchImplementation, `${publicTunnelBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: JSON.stringify(createPublicInferenceProbeBody(PUBLIC_INFERENCE_PROBE_MODEL)),
  }).catch(() => new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } }))

  return Object.freeze([
    Object.freeze({
      name: 'named-tunnel-public-health' as const,
      status: health.httpStatus === 200 && health.ok === true && health.service === 'cpa-router' ? 'ok' as const : 'blocked' as const,
      httpStatus: health.httpStatus,
    }),
    Object.freeze({
      name: 'named-tunnel-protected-endpoints' as const,
      status: protectedResponse.status === 401 ? 'ok' as const : 'blocked' as const,
      httpStatus: protectedResponse.status,
    }),
    Object.freeze({
      name: 'named-tunnel-public-inference' as const,
      status: isPublicInferenceBlockedStatus(publicInferenceResponse.status) ? 'ok' as const : 'blocked' as const,
      httpStatus: publicInferenceResponse.status,
    }),
  ])
}

function createNextSteps(checks: readonly TunnelPreflightCheck[], tunnelName: string | null, publicTunnelBaseUrl: string | null): readonly string[] {
  const steps: string[] = []
  const cli = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'cloudflared-cli' }> => check.name === 'cloudflared-cli')
  const auth = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'cloudflared-auth' }> => check.name === 'cloudflared-auth')
  const localHealth = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'cpa-router-local-health' }> => check.name === 'cpa-router-local-health')
  const namedTunnel = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'named-tunnel' }> => check.name === 'named-tunnel')
  const publicHealth = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'named-tunnel-public-health' }> => check.name === 'named-tunnel-public-health')
  const protectedEndpoint = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'named-tunnel-protected-endpoints' }> => check.name === 'named-tunnel-protected-endpoints')
  const publicInference = checks.find((check): check is Extract<TunnelPreflightCheck, { name: 'named-tunnel-public-inference' }> => check.name === 'named-tunnel-public-inference')

  if (cli?.status === 'blocked') {
    steps.push('Install cloudflared on this machine.')
  }
  if (auth?.status === 'blocked' && auth.reason === 'missing-origin-cert') {
    steps.push('Run cloudflared tunnel login in a browser session for the Cloudflare account that owns the tunnel hostname.')
  } else if (auth?.status === 'blocked') {
    steps.push('Fix cloudflared tunnel list before creating or verifying a named tunnel.')
  }
  if (localHealth?.status === 'blocked') {
    steps.push('Start local Docker cpa-router on CPA_ROUTER_LOCAL_URL, then verify /health returns service=cpa-router.')
  }
  if (namedTunnel?.status === 'skipped') {
    steps.push('Set CPA_ROUTER_NAMED_TUNNEL_NAME to the intended Cloudflare named tunnel.')
  } else if (namedTunnel?.status === 'blocked' && tunnelName !== null) {
    steps.push(`Create the named tunnel: cloudflared tunnel create ${tunnelName}.`)
  }
  if (publicHealth?.status === 'skipped' || protectedEndpoint?.status === 'skipped' || publicInference?.status === 'skipped') {
    steps.push('Set CPA_ROUTER_NAMED_TUNNEL_HOSTNAME to the stable public hostname after routing DNS to the named tunnel.')
  }
  if (publicTunnelBaseUrl !== null && (publicHealth?.status === 'blocked' || protectedEndpoint?.status === 'blocked')) {
    steps.push('Run cloudflared tunnel route dns for the hostname and start the named tunnel pointed at local cpa-router.')
  }
  if (publicTunnelBaseUrl !== null && publicInference?.status === 'blocked') {
    steps.push('Restrict Cloudflare Tunnel ingress so the public hostname cannot reach raw CPA /v1 inference routes.')
  }
  if (steps.length === 0) {
    steps.push('Set Vercel CPA_ROUTER_BASE_URL to the named tunnel hostname, redeploy, then rerun gateway:preflight without quick-tunnel acceptance.')
  }

  return Object.freeze(steps)
}

async function getPublicStatus(fetchImplementation: typeof fetch, url: string): Promise<Readonly<{ httpStatus: number; ok?: boolean; service?: string }>> {
  const response = await request(fetchImplementation, url, {
    method: 'GET',
    headers: Object.freeze({ accept: 'application/json' }),
  }).catch(() => new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } }))
  const body = await readJsonBestEffort(response)

  return Object.freeze({
    httpStatus: response.status,
    ok: typeof body.ok === 'boolean' ? body.ok : undefined,
    service: typeof body.service === 'string' ? body.service : undefined,
  })
}

async function request(fetchImplementation: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    return await fetchImplementation(url, Object.freeze({ ...init, signal: controller.signal }))
  } finally {
    clearTimeout(timeout)
  }
}

async function readJsonBestEffort(response: Response): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('application/json')) {
    return Object.freeze({})
  }

  const text = await readBoundedResponseText(response)
  try {
    const parsed = JSON.parse(text) as unknown
    return isPlainObject(parsed) ? parsed : Object.freeze({})
  } catch {
    return Object.freeze({})
  }
}

async function readBoundedResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let byteLength = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      const body = new Uint8Array(byteLength)
      let offset = 0
      for (const chunk of chunks) {
        body.set(chunk, offset)
        offset += chunk.byteLength
      }
      return new TextDecoder().decode(body)
    }

    byteLength += value.byteLength
    if (byteLength > MAX_RESPONSE_BODY_BYTES) {
      await reader.cancel()
      return ''
    }
    chunks.push(value)
  }
}

function readOptionalValue(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed || null
}

function createPublicInferenceProbeBody(model: string): Readonly<{ model: string; messages: readonly Readonly<{ role: 'user'; content: string }>[]; stream: false }> {
  return Object.freeze({
    model,
    messages: Object.freeze([Object.freeze({ role: 'user' as const, content: 'Reply exactly: tunnel-bypass-check' })]),
    stream: false as const,
  })
}

function isPublicInferenceBlockedStatus(status: number): boolean {
  return status === 401 || status === 404
}

function readPublicTunnelBaseUrl(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) {
    return null
  }
  return normalizeOrigin(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
}

function normalizeOrigin(rawUrl: string): string {
  const parsedUrl = new URL(rawUrl)
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Cloudflare named tunnel preflight URL must use HTTP or HTTPS')
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('Cloudflare named tunnel preflight URL must not include credentials, query, or hash')
  }
  parsedUrl.pathname = ''
  return parsedUrl.toString().replace(/\/$/, '')
}

function sanitizeSingleLine(value: string): string {
  return value.split(/\r?\n/u)[0]?.replace(/[^\w .:()/-]/g, '').trim() ?? ''
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function runCommandDefault(command: string, args: readonly string[]): Promise<string> {
  const result = await execFileAsync(command, [...args], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })
  return `${result.stdout}${result.stderr}`
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const result = await runCloudflareNamedTunnelPreflight()
  process.stdout.write(`${serializeCloudflareNamedTunnelPreflightResult(result)}\n`)
  process.exit(result.status === 'ready' ? 0 : 1)
}

if (process.argv[1]?.endsWith('cloudflare-named-tunnel-preflight.ts')) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Cloudflare named tunnel preflight failed.'
    process.stderr.write(`${message}\n`)
    process.exit(1)
  })
}
