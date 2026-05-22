import { z } from 'zod'

import type { AuthorizationUrlAllowlistEntry, CLIProxySidecarConfig } from '@/modules/connector/cliproxy-sidecar-connector'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  AUTH_SESSION_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIPROXY_SIDECAR_BASE_URL: z.string().optional(),
  CLIPROXY_SIDECAR_TIMEOUT_MS: z.coerce.number().int().min(100).max(5_000).optional(),
  CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: z.string().optional(),
  CLIPROXY_SIDECAR_BEARER_TOKEN: z.string().trim().min(1).refine((value) => !/[\r\n]/.test(value), 'must not contain CR or LF').optional(),
  CPA_ROUTER_BASE_URL: z.string().optional(),
  CPA_ROUTER_INTERNAL_BEARER_TOKEN: z.string().trim().min(1).refine((value) => !/[\r\n]/.test(value), 'must not contain CR or LF').optional(),
  // Opt-in to allow HTTP for internal service URLs (e.g. Docker bridge networks).
  // Never set this when the sidecar URL is reachable from public networks.
  CLIPROXY_SIDECAR_ALLOW_HTTP: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
})

export type AppConfig = Readonly<{
  databaseUrl: string
  redisUrl: string
  authSessionSecret: string
  nodeEnv: 'development' | 'test' | 'production'
  cliproxySidecar: CLIProxySidecarConfig | null
}>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env)

  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${result.error.message}`)
  }

  try {
    return Object.freeze({
      databaseUrl: result.data.DATABASE_URL,
      redisUrl: result.data.REDIS_URL,
      authSessionSecret: result.data.AUTH_SESSION_SECRET,
      nodeEnv: result.data.NODE_ENV,
      cliproxySidecar: createCLIProxySidecarConfig(result.data),
    })
  } catch (error) {
    throw new Error(`Invalid environment configuration: ${error instanceof Error ? error.message : 'invalid cliproxy sidecar config'}`)
  }
}

type ParsedEnv = z.infer<typeof envSchema>

function createCLIProxySidecarConfig(env: ParsedEnv): CLIProxySidecarConfig | null {
  const hasAnySidecarConfig = Boolean(
    env.CLIPROXY_SIDECAR_BASE_URL
      || env.CLIPROXY_SIDECAR_TIMEOUT_MS
      || env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST
      || env.CLIPROXY_SIDECAR_BEARER_TOKEN
      || env.CPA_ROUTER_BASE_URL
      || env.CPA_ROUTER_INTERNAL_BEARER_TOKEN,
  )

  if (!hasAnySidecarConfig) {
    return null
  }

  if (!env.CLIPROXY_SIDECAR_BASE_URL || !env.CLIPROXY_SIDECAR_TIMEOUT_MS || !env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST) {
    throw new Error('cliproxy sidecar config is incomplete')
  }

  if (env.NODE_ENV === 'production' && !env.CLIPROXY_SIDECAR_BEARER_TOKEN) {
    throw new Error('cliproxy sidecar bearer token is required in production')
  }

  if (env.CPA_ROUTER_INTERNAL_BEARER_TOKEN && !env.CPA_ROUTER_BASE_URL) {
    throw new Error('cpa-router base URL is required when internal bearer token is configured')
  }

  if (env.NODE_ENV === 'production' && env.CPA_ROUTER_BASE_URL && !env.CPA_ROUTER_INTERNAL_BEARER_TOKEN) {
    throw new Error('cpa-router internal bearer token is required in production')
  }

  const allowHttp = env.CLIPROXY_SIDECAR_ALLOW_HTTP === true
  const baseUrl = parseSidecarBaseUrl(env.CLIPROXY_SIDECAR_BASE_URL, env.NODE_ENV, allowHttp)
  const streamingBaseUrl = env.CPA_ROUTER_BASE_URL ? parseSidecarBaseUrl(env.CPA_ROUTER_BASE_URL, env.NODE_ENV, allowHttp) : null

  return Object.freeze({
    baseUrl,
    timeoutMs: env.CLIPROXY_SIDECAR_TIMEOUT_MS,
    authorizationUrlAllowlist: parseAuthorizationUrlAllowlist(env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST, env.NODE_ENV, allowHttp),
    ...(env.CLIPROXY_SIDECAR_BEARER_TOKEN ? { bearerToken: env.CLIPROXY_SIDECAR_BEARER_TOKEN } : {}),
    ...(streamingBaseUrl ? { streamingBaseUrl } : {}),
    ...(env.CPA_ROUTER_INTERNAL_BEARER_TOKEN ? { streamingBearerToken: env.CPA_ROUTER_INTERNAL_BEARER_TOKEN } : {}),
    ...(allowHttp ? { allowHttp: true } : {}),
  })
}

function parseSidecarBaseUrl(baseUrl: string, nodeEnv: ParsedEnv['NODE_ENV'], allowHttp: boolean): string {
  const parsedUrl = new URL(baseUrl)

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('cliproxy sidecar base URL protocol is not supported')
  }

  if (parsedUrl.protocol === 'http:' && !allowHttp && (nodeEnv === 'production' || !isLocalhost(parsedUrl.hostname))) {
    throw new Error('cliproxy sidecar base URL HTTP entries are only allowed for local development')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('cliproxy sidecar base URL cannot include credentials, query, or hash')
  }

  if (nodeEnv === 'production' && !parsedUrl.hostname) {
    throw new Error('production cliproxy sidecar base URL must include an explicit host')
  }

  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('cliproxy sidecar base URL must not include a path')
  }

  parsedUrl.pathname = ''

  return parsedUrl.toString().replace(/\/$/, '')
}

function parseAuthorizationUrlAllowlist(value: string, nodeEnv: ParsedEnv['NODE_ENV'], allowHttp: boolean): readonly AuthorizationUrlAllowlistEntry[] {
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => parseAuthorizationUrlAllowlistEntry(entry, nodeEnv, allowHttp))

  if (entries.length === 0) {
    throw new Error('cliproxy authorization URL allowlist cannot be empty')
  }

  return Object.freeze(entries)
}

const BLOCKED_AUTHORIZATION_PATH_PREFIXES = Object.freeze(['/api/management', '/management', '/dashboard', '/debug', '/metrics'])

function parseAuthorizationUrlAllowlistEntry(entry: string, nodeEnv: ParsedEnv['NODE_ENV'], allowHttp: boolean): AuthorizationUrlAllowlistEntry {
  const parsedUrl = new URL(entry)

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('cliproxy authorization URL allowlist protocol is not supported')
  }

  if (parsedUrl.protocol === 'http:' && !allowHttp && (nodeEnv === 'production' || !isLocalhost(parsedUrl.hostname))) {
    throw new Error('cliproxy authorization URL allowlist HTTP entries are only allowed for local development')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('cliproxy authorization URL allowlist entry cannot include credentials, query, or hash')
  }

  const pathPrefix = parsedUrl.pathname.replace(/\/$/, '') || '/'

  if (isBlockedAuthorizationPathPrefix(pathPrefix)) {
    throw new Error('cliproxy authorization URL allowlist entry path is blocked')
  }

  const canonicalPort = canonicalizeDefaultPort(parsedUrl.protocol, parsedUrl.port)

  return Object.freeze({
    protocol: parsedUrl.protocol,
    hostname: parsedUrl.hostname.toLowerCase(),
    ...(canonicalPort ? { port: canonicalPort } : {}),
    pathPrefix,
  })
}

function canonicalizeDefaultPort(protocol: string, port: string): string {
  if (!port) {
    return ''
  }

  if ((protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80')) {
    return ''
  }

  return port
}

function isBlockedAuthorizationPathPrefix(pathPrefix: string): boolean {
  const normalizedPathPrefix = pathPrefix.toLowerCase()

  return BLOCKED_AUTHORIZATION_PATH_PREFIXES.some(
    (blockedPrefix) => normalizedPathPrefix === blockedPrefix || normalizedPathPrefix.startsWith(`${blockedPrefix}/`),
  )
}

function isLocalhost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}
