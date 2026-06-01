import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { loadEnvConfig } from '@next/env'

type PreflightCheck =
  | Readonly<{ name: 'vercel-env'; status: 'ok' | 'blocked'; missing: readonly string[]; redisSatisfiedBy: 'REDIS_URL' | 'KV_URL' | null }>
  | Readonly<{ name: 'vercel-marketplace-storage'; status: 'ok' | 'blocked'; missing: readonly ('Neon' | 'Upstash')[] }>
  | Readonly<{ name: 'gateway-health'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number; publicStatus?: string }>
  | Readonly<{ name: 'gateway-readiness'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number; publicStatus?: string }>
  | Readonly<{ name: 'cpa-router-tunnel-durability'; status: 'ok' | 'blocked' | 'skipped'; mode?: CpaRouterTunnelMode }>
  | Readonly<{ name: 'cpa-router-health'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>
  | Readonly<{ name: 'cpa-router-protected-endpoints'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>
  | Readonly<{ name: 'cpa-router-public-inference'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>

export type VercelFreeGatewayPreflightResult = Readonly<{
  status: 'ready' | 'blocked'
  checks: readonly PreflightCheck[]
  nextSteps: readonly string[]
}>

export type VercelFreeGatewayPreflightCommandRunner = (command: string, args: readonly string[]) => Promise<string>

type VercelFreeGatewayPreflightDependencies = Readonly<{
  env?: Readonly<Record<string, string | undefined>>
  runCommand?: VercelFreeGatewayPreflightCommandRunner
  fetch?: typeof fetch
  readVercelEnvSnapshot?: (runCommand: VercelFreeGatewayPreflightCommandRunner) => Promise<VercelEnvSnapshot | null>
}>

type VercelEnvSnapshot = Readonly<{
  presentNames: ReadonlySet<string>
  emptyNames: ReadonlySet<string>
}>

type CpaRouterTunnelMode = 'internal' | 'cloudflare-quick' | 'cloudflare-quick-acceptance' | 'cloudflare-named' | 'public-durable-candidate'

const execFileAsync = promisify(execFile)
const REQUEST_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BODY_BYTES = 64 * 1024
const PUBLIC_INFERENCE_PROBE_MODEL = 'gpt-5.5'
const REQUIRED_ENV_NAMES = Object.freeze([
  'DATABASE_URL',
  'AUTH_SESSION_SECRET',
  'APP_ORIGIN',
  'BUYER_API_KEY_TRUSTED_ORIGINS',
  'CPA_ROUTER_BASE_URL',
  'CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED',
  'CPA_ROUTER_INTERNAL_BEARER_TOKEN',
  'ADMIN_EMAIL',
  'ADMIN_PASSWORD',
  'ADMIN_TRIGGER_TOKEN',
  'DEV_BUYER_BOOTSTRAP_ENABLED',
] as const)

export async function runVercelFreeGatewayPreflight(
  dependencies: VercelFreeGatewayPreflightDependencies = {},
): Promise<VercelFreeGatewayPreflightResult> {
  const env = dependencies.env ?? process.env
  const runCommand = dependencies.runCommand ?? runCommandDefault
  const fetchImplementation = dependencies.fetch ?? fetch
  const checks: PreflightCheck[] = []

  const envListOutput = await runCommand('vercel', ['env', 'ls']).catch(() => '')
  const marketplaceInstallationsOutput = await runCommand('vercel', ['integration', 'installations']).catch(() => '')
  const marketplaceResourceListOutput = checkMarketplaceStorage(marketplaceInstallationsOutput).status === 'blocked'
    ? await runCommand('vercel', ['integration', 'list']).catch(() => '')
    : ''
  const marketplaceOutput = `${marketplaceInstallationsOutput}\n${marketplaceResourceListOutput}`
  const envSnapshot = await (dependencies.readVercelEnvSnapshot ?? readVercelEnvSnapshotDefault)(runCommand).catch(() => null)

  checks.push(checkVercelEnv(envListOutput, envSnapshot))
  checks.push(checkMarketplaceStorage(marketplaceOutput))
  checks.push(...(await checkGateway(fetchImplementation, env.GATEWAY_ORIGIN)))
  checks.push(checkCpaRouterTunnelDurability(env.CPA_ROUTER_BASE_URL, env.CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED === 'true'))
  checks.push(...(await checkCpaRouter(fetchImplementation, env.CPA_ROUTER_BASE_URL)))

  const blockedChecks = checks.filter((check) => check.status === 'blocked')
  const status = blockedChecks.length === 0 ? 'ready' : 'blocked'

  return Object.freeze({
    status,
    checks: Object.freeze(checks),
    nextSteps: Object.freeze(createNextSteps(checks)),
  })
}

export function serializeVercelFreeGatewayPreflightResult(result: VercelFreeGatewayPreflightResult): string {
  return JSON.stringify(result, null, 2)
}

function checkVercelEnv(output: string, snapshot: VercelEnvSnapshot | null): PreflightCheck {
  const listedEnvNames = extractKnownEnvNames(output)
  const encryptedListedEnvNames = extractKnownEncryptedEnvNames(output)
  const envNames = new Set(listedEnvNames)
  for (const name of snapshot?.presentNames ?? []) {
    envNames.add(name)
  }
  const emptyNames = new Set(Array.from(snapshot?.emptyNames ?? []).filter((name) => !encryptedListedEnvNames.has(name)))
  const hasNonEmptyEnv = (name: string): boolean => envNames.has(name) && !emptyNames.has(name)
  const redisSatisfiedBy = hasNonEmptyEnv('REDIS_URL') ? 'REDIS_URL' : hasNonEmptyEnv('KV_URL') ? 'KV_URL' : null
  const missing = REQUIRED_ENV_NAMES.filter((name) => !hasNonEmptyEnv(name))
  const missingWithRedis = redisSatisfiedBy === null ? [...missing, 'REDIS_URL or KV_URL'] : missing

  return Object.freeze({
    name: 'vercel-env' as const,
    status: missingWithRedis.length === 0 ? 'ok' as const : 'blocked' as const,
    missing: Object.freeze(missingWithRedis),
    redisSatisfiedBy,
  })
}

function extractKnownEnvNames(output: string): Set<string> {
  const knownNames = new Set<string>([...REQUIRED_ENV_NAMES, 'REDIS_URL', 'KV_URL'])
  return new Set(Array.from(knownNames).filter((name) => new RegExp(`(?:^|\\s)${escapeRegExp(name)}(?:\\s|$)`).test(output)))
}

function extractKnownEncryptedEnvNames(output: string): Set<string> {
  const knownNames = new Set<string>([...REQUIRED_ENV_NAMES, 'REDIS_URL', 'KV_URL'])
  return new Set(
    Array.from(knownNames).filter((name) =>
      output
        .split(/\r?\n/u)
        .some((line) => new RegExp(`^\\s*${escapeRegExp(name)}\\s+Encrypted(?:\\s|$)`).test(line)),
    ),
  )
}

function checkMarketplaceStorage(output: string): PreflightCheck {
  const missing: ('Neon' | 'Upstash')[] = []
  if (!/\bNeon\b/i.test(output)) {
    missing.push('Neon')
  }
  if (!/\bUpstash\b/i.test(output)) {
    missing.push('Upstash')
  }

  return Object.freeze({
    name: 'vercel-marketplace-storage' as const,
    status: missing.length === 0 ? 'ok' as const : 'blocked' as const,
    missing: Object.freeze(missing),
  })
}

function checkCpaRouterTunnelDurability(rawCpaRouterBaseUrl: string | undefined, allowQuickTunnelAcceptance: boolean): PreflightCheck {
  const cpaRouterBaseUrl = normalizeOrigin(rawCpaRouterBaseUrl)
  if (cpaRouterBaseUrl === null) {
    return Object.freeze({ name: 'cpa-router-tunnel-durability' as const, status: 'skipped' as const })
  }

  const hostname = new URL(cpaRouterBaseUrl).hostname.toLowerCase()
  if (isInternalCpaRouterHostname(hostname)) {
    return Object.freeze({ name: 'cpa-router-tunnel-durability' as const, status: 'ok' as const, mode: 'internal' as const })
  }
  if (isCloudflareQuickTunnelHostname(hostname)) {
    return Object.freeze({
      name: 'cpa-router-tunnel-durability' as const,
      status: allowQuickTunnelAcceptance ? 'ok' as const : 'blocked' as const,
      mode: allowQuickTunnelAcceptance ? 'cloudflare-quick-acceptance' as const : 'cloudflare-quick' as const,
    })
  }
  if (isCloudflareNamedTunnelHostname(hostname)) {
    return Object.freeze({ name: 'cpa-router-tunnel-durability' as const, status: 'ok' as const, mode: 'cloudflare-named' as const })
  }

  return Object.freeze({
    name: 'cpa-router-tunnel-durability' as const,
    status: 'ok' as const,
    mode: 'public-durable-candidate' as const,
  })
}

async function checkGateway(fetchImplementation: typeof fetch, rawGatewayOrigin: string | undefined): Promise<readonly PreflightCheck[]> {
  const gatewayOrigin = normalizeOrigin(rawGatewayOrigin)
  if (gatewayOrigin === null) {
    return Object.freeze([
      Object.freeze({ name: 'gateway-health' as const, status: 'skipped' as const }),
      Object.freeze({ name: 'gateway-readiness' as const, status: 'skipped' as const }),
    ])
  }

  const health = await getPublicStatus(fetchImplementation, `${gatewayOrigin}/api/health`)
  const readiness = await getPublicStatus(fetchImplementation, `${gatewayOrigin}/api/ready`)

  return Object.freeze([
    Object.freeze({
      name: 'gateway-health' as const,
      status: health.httpStatus === 200 && health.publicStatus === 'ok' ? 'ok' as const : 'blocked' as const,
      httpStatus: health.httpStatus,
      publicStatus: health.publicStatus,
    }),
    Object.freeze({
      name: 'gateway-readiness' as const,
      status: readiness.httpStatus === 200 && readiness.publicStatus === 'ready' ? 'ok' as const : 'blocked' as const,
      httpStatus: readiness.httpStatus,
      publicStatus: readiness.publicStatus,
    }),
  ])
}

async function checkCpaRouter(fetchImplementation: typeof fetch, rawCpaRouterBaseUrl: string | undefined): Promise<readonly PreflightCheck[]> {
  const cpaRouterBaseUrl = normalizeOrigin(rawCpaRouterBaseUrl)
  if (cpaRouterBaseUrl === null) {
    return Object.freeze([
      Object.freeze({ name: 'cpa-router-health' as const, status: 'skipped' as const }),
      Object.freeze({ name: 'cpa-router-protected-endpoints' as const, status: 'skipped' as const }),
      Object.freeze({ name: 'cpa-router-public-inference' as const, status: 'skipped' as const }),
    ])
  }

  const health = await getPublicStatus(fetchImplementation, `${cpaRouterBaseUrl}/health`)
  const protectedResponse = await request(fetchImplementation, `${cpaRouterBaseUrl}/supplier-accounts/refresh-health`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: '{}',
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response('{}', { status: 408, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } })
  })
  const publicInferenceResponse = await checkPublicCpaRouterInference(fetchImplementation, cpaRouterBaseUrl)

  return Object.freeze([
    Object.freeze({
      name: 'cpa-router-health' as const,
      status: health.httpStatus === 200 && health.ok === true && health.service === 'cpa-router' ? 'ok' as const : 'blocked' as const,
      httpStatus: health.httpStatus,
    }),
    Object.freeze({
      name: 'cpa-router-protected-endpoints' as const,
      status: protectedResponse.status === 401 ? 'ok' as const : 'blocked' as const,
      httpStatus: protectedResponse.status,
    }),
    Object.freeze({
      name: 'cpa-router-public-inference' as const,
      status: publicInferenceResponse === null
        ? 'skipped' as const
        : isPublicInferenceBlockedStatus(publicInferenceResponse.status) ? 'ok' as const : 'blocked' as const,
      httpStatus: publicInferenceResponse?.status,
    }),
  ])
}

function createNextSteps(checks: readonly PreflightCheck[]): readonly string[] {
  const steps: string[] = []
  const envCheck = checks.find((check): check is Extract<PreflightCheck, { name: 'vercel-env' }> => check.name === 'vercel-env')
  const marketplaceCheck = checks.find((check): check is Extract<PreflightCheck, { name: 'vercel-marketplace-storage' }> => check.name === 'vercel-marketplace-storage')
  const gatewayReadiness = checks.find((check): check is Extract<PreflightCheck, { name: 'gateway-readiness' }> => check.name === 'gateway-readiness')
  const cpaTunnelDurability = checks.find((check): check is Extract<PreflightCheck, { name: 'cpa-router-tunnel-durability' }> => check.name === 'cpa-router-tunnel-durability')
  const cpaHealth = checks.find((check): check is Extract<PreflightCheck, { name: 'cpa-router-health' }> => check.name === 'cpa-router-health')
  const cpaPublicInference = checks.find((check): check is Extract<PreflightCheck, { name: 'cpa-router-public-inference' }> => check.name === 'cpa-router-public-inference')

  if (marketplaceCheck?.status === 'blocked') {
    steps.push('Accept Neon and Upstash marketplace terms in your Vercel account, then rerun the free-plan integration add commands.')
  }
  if (envCheck?.status === 'blocked') {
    steps.push(`Add missing Vercel env names: ${envCheck.missing.join(', ')}.`)
  }
  if (gatewayReadiness?.status === 'blocked') {
    steps.push('Redeploy after Vercel env and hosted storage are ready, then rerun this preflight.')
  }
  if (cpaTunnelDurability?.status === 'blocked') {
    steps.push('Replace the Cloudflare quick tunnel with a named/durable tunnel, or set CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=true only for a temporary acceptance smoke.')
  }
  if (cpaHealth?.status === 'blocked') {
    steps.push('Restart local Docker cpa-router and Cloudflare Tunnel, then rerun this preflight with CPA_ROUTER_BASE_URL.')
  }
  if (cpaPublicInference?.status === 'blocked') {
    steps.push('Restrict the public CPA router tunnel so raw /v1 inference routes are not reachable without the marketplace gateway.')
  }
  if (steps.length === 0) {
    steps.push('Run npm run gateway:smoke with a funded buyer key.')
  }

  return Object.freeze(steps)
}

async function getPublicStatus(fetchImplementation: typeof fetch, url: string): Promise<Readonly<{ httpStatus: number; publicStatus?: string; ok?: boolean; service?: string }>> {
  const response = await request(fetchImplementation, url, {
    method: 'GET',
    headers: Object.freeze({ accept: 'application/json' }),
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response('{}', { status: 408, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } })
  })
  const body = await readJsonBestEffort(response)

  return Object.freeze({
    httpStatus: response.status,
    publicStatus: typeof body.status === 'string' ? body.status : undefined,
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

function normalizeOrigin(rawUrl: string | undefined): string | null {
  const value = (rawUrl ?? '').trim()
  if (!value) {
    return null
  }

  const parsedUrl = new URL(value)
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('preflight URL must use HTTP or HTTPS')
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('preflight URL must not include credentials, query, or hash')
  }
  parsedUrl.pathname = ''

  return parsedUrl.toString().replace(/\/$/, '')
}

function isInternalCpaRouterHostname(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()

  return normalizedHostname === 'cpa-router' || isLocalhost(normalizedHostname)
}

async function checkPublicCpaRouterInference(fetchImplementation: typeof fetch, cpaRouterBaseUrl: string): Promise<Response | null> {
  const hostname = new URL(cpaRouterBaseUrl).hostname
  if (isInternalCpaRouterHostname(hostname)) {
    return null
  }

  return request(fetchImplementation, `${cpaRouterBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: JSON.stringify(createPublicInferenceProbeBody(PUBLIC_INFERENCE_PROBE_MODEL)),
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response('{}', { status: 408, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 599, headers: { 'content-type': 'application/json' } })
  })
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

function isCloudflareQuickTunnelHostname(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.trycloudflare.com')
}

function isCloudflareNamedTunnelHostname(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.cfargotunnel.com')
}

function isLocalhost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

async function runCommandDefault(command: string, args: readonly string[]): Promise<string> {
  const result = await execFileAsync(command, [...args], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })
  return `${result.stdout}${result.stderr}`
}

async function readVercelEnvSnapshotDefault(runCommand: VercelFreeGatewayPreflightCommandRunner): Promise<VercelEnvSnapshot | null> {
  const directory = await mkdtemp(join(tmpdir(), 'everyones-vercel-env-'))
  await chmod(directory, 0o700).catch(() => undefined)
  const outputPath = join(directory, '.env.production.local')

  try {
    await runCommand('vercel', ['env', 'pull', outputPath, '--environment=production', '--yes'])
    const contents = await readFile(outputPath, 'utf8')
    const snapshot = parseVercelEnvSnapshot(contents)
    if (snapshot.presentNames.size > 0 && snapshot.presentNames.size === snapshot.emptyNames.size) {
      return null
    }
    return snapshot
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

function parseVercelEnvSnapshot(contents: string): VercelEnvSnapshot {
  const presentNames = new Set<string>()
  const emptyNames = new Set<string>()
  const knownNames = new Set<string>([...REQUIRED_ENV_NAMES, 'REDIS_URL', 'KV_URL'])

  for (const rawLine of contents.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }

    const separatorIndex = line.indexOf('=')
    if (separatorIndex <= 0) {
      continue
    }

    const name = line.slice(0, separatorIndex)
    if (!knownNames.has(name)) {
      continue
    }

    const rawValue = line.slice(separatorIndex + 1)
    presentNames.add(name)
    if (isEmptyDotenvValue(rawValue)) {
      emptyNames.add(name)
    }
  }

  return Object.freeze({
    presentNames: Object.freeze(presentNames),
    emptyNames: Object.freeze(emptyNames),
  })
}

function isEmptyDotenvValue(rawValue: string): boolean {
  const value = rawValue.trim()
  return value === '' || value === '""' || value === "''"
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const result = await runVercelFreeGatewayPreflight()
  process.stdout.write(`${serializeVercelFreeGatewayPreflightResult(result)}\n`)
  process.exit(result.status === 'ready' ? 0 : 1)
}

if (process.argv[1]?.endsWith('vercel-free-gateway-preflight.ts')) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Vercel free gateway preflight failed.'
    process.stderr.write(`${message}\n`)
    process.exit(1)
  })
}
