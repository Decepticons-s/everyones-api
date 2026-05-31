import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { loadEnvConfig } from '@next/env'

type PreflightCheck =
  | Readonly<{ name: 'vercel-env'; status: 'ok' | 'blocked'; missing: readonly string[]; redisSatisfiedBy: 'REDIS_URL' | 'KV_URL' | null }>
  | Readonly<{ name: 'vercel-marketplace-storage'; status: 'ok' | 'blocked'; missing: readonly ('Neon' | 'Upstash')[] }>
  | Readonly<{ name: 'gateway-health'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number; publicStatus?: string }>
  | Readonly<{ name: 'gateway-readiness'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number; publicStatus?: string }>
  | Readonly<{ name: 'cpa-router-health'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>
  | Readonly<{ name: 'cpa-router-protected-endpoints'; status: 'ok' | 'blocked' | 'skipped'; httpStatus?: number }>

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
}>

const execFileAsync = promisify(execFile)
const REQUEST_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BODY_BYTES = 64 * 1024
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

  const [envListOutput, marketplaceOutput] = await Promise.all([
    runCommand('vercel', ['env', 'ls']).catch(() => ''),
    runCommand('vercel', ['integration', 'installations']).catch(() => ''),
  ])

  checks.push(checkVercelEnv(envListOutput))
  checks.push(checkMarketplaceStorage(marketplaceOutput))
  checks.push(...(await checkGateway(fetchImplementation, env.GATEWAY_ORIGIN)))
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

function checkVercelEnv(output: string): PreflightCheck {
  const envNames = extractKnownEnvNames(output)
  const redisSatisfiedBy = envNames.has('REDIS_URL') ? 'REDIS_URL' : envNames.has('KV_URL') ? 'KV_URL' : null
  const missing = REQUIRED_ENV_NAMES.filter((name) => !envNames.has(name))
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
  ])
}

function createNextSteps(checks: readonly PreflightCheck[]): readonly string[] {
  const steps: string[] = []
  const envCheck = checks.find((check): check is Extract<PreflightCheck, { name: 'vercel-env' }> => check.name === 'vercel-env')
  const marketplaceCheck = checks.find((check): check is Extract<PreflightCheck, { name: 'vercel-marketplace-storage' }> => check.name === 'vercel-marketplace-storage')
  const gatewayReadiness = checks.find((check): check is Extract<PreflightCheck, { name: 'gateway-readiness' }> => check.name === 'gateway-readiness')
  const cpaHealth = checks.find((check): check is Extract<PreflightCheck, { name: 'cpa-router-health' }> => check.name === 'cpa-router-health')

  if (marketplaceCheck?.status === 'blocked') {
    steps.push('Accept Neon and Upstash marketplace terms in your Vercel account, then rerun the free-plan integration add commands.')
  }
  if (envCheck?.status === 'blocked') {
    steps.push(`Add missing Vercel env names: ${envCheck.missing.join(', ')}.`)
  }
  if (gatewayReadiness?.status === 'blocked') {
    steps.push('Redeploy after Vercel env and hosted storage are ready, then rerun this preflight.')
  }
  if (cpaHealth?.status === 'blocked') {
    steps.push('Restart local Docker cpa-router and Cloudflare Tunnel, then rerun this preflight with CPA_ROUTER_BASE_URL.')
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

async function runCommandDefault(command: string, args: readonly string[]): Promise<string> {
  const result = await execFileAsync(command, [...args], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })
  return `${result.stdout}${result.stderr}`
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
