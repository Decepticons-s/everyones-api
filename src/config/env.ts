import { z } from 'zod'

import type { AuthorizationUrlAllowlistEntry, CLIProxySidecarConfig } from '@/modules/connector/cliproxy-sidecar-connector'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).optional(),
  KV_URL: z.string().min(1).optional(),
  AUTH_SESSION_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIPROXY_SIDECAR_BASE_URL: z.string().optional(),
  CLIPROXY_SIDECAR_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).optional(),
  CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: z.string().optional(),
  CLIPROXY_SIDECAR_BEARER_TOKEN: z.string().trim().min(1).refine((value) => !/[\r\n]/.test(value), 'must not contain CR or LF').optional(),
  CPA_ROUTER_BASE_URL: z.string().optional(),
  CPA_ROUTER_INTERNAL_BEARER_TOKEN: z.string().trim().min(1).refine((value) => !/[\r\n]/.test(value), 'must not contain CR or LF').optional(),
  CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  // Opt-in to allow HTTP for internal service URLs (e.g. Docker bridge networks).
  // Never set this when the sidecar URL is reachable from public networks.
  CLIPROXY_SIDECAR_ALLOW_HTTP: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
}).superRefine((env, ctx) => {
  if (!env.REDIS_URL && !env.KV_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['REDIS_URL'],
      message: 'REDIS_URL or KV_URL is required',
    })
  }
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
      redisUrl: result.data.REDIS_URL ?? result.data.KV_URL ?? '',
      authSessionSecret: result.data.AUTH_SESSION_SECRET,
      nodeEnv: result.data.NODE_ENV,
      cliproxySidecar: createCLIProxySidecarConfig(result.data),
    })
  } catch (error) {
    throw new Error(`Invalid environment configuration: ${error instanceof Error ? error.message : 'invalid cliproxy connector config'}`)
  }
}

type ParsedEnv = z.infer<typeof envSchema>

const defaultCpaRouterTimeoutMs = 60_000
const defaultCpaRouterAuthorizationUrlAllowlist = 'https://auth.openai.com,https://claude.ai,https://accounts.google.com'

function createCLIProxySidecarConfig(env: ParsedEnv): CLIProxySidecarConfig | null {
  const hasLegacySidecarConfig = Boolean(
    env.CLIPROXY_SIDECAR_BASE_URL
      || env.CLIPROXY_SIDECAR_TIMEOUT_MS
      || env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST
      || env.CLIPROXY_SIDECAR_BEARER_TOKEN,
  )
  const hasCpaRouterConfig = Boolean(env.CPA_ROUTER_BASE_URL || env.CPA_ROUTER_INTERNAL_BEARER_TOKEN)

  if (!hasLegacySidecarConfig && !hasCpaRouterConfig) {
    return null
  }

  if (env.CPA_ROUTER_INTERNAL_BEARER_TOKEN && !env.CPA_ROUTER_BASE_URL) {
    throw new Error('cpa-router base URL is required when internal bearer token is configured')
  }

  if (env.CPA_ROUTER_BASE_URL && !env.CPA_ROUTER_INTERNAL_BEARER_TOKEN) {
    throw new Error('cpa-router internal bearer token is required')
  }

  const allowHttp = env.CLIPROXY_SIDECAR_ALLOW_HTTP === true
  const allowPublicTunnel = env.CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED === true
  const allowQuickTunnelAcceptance = env.CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED === true
  const cpaRouterBaseUrl = env.CPA_ROUTER_BASE_URL
    ? parseCpaRouterBaseUrl(env.CPA_ROUTER_BASE_URL, allowPublicTunnel, env.NODE_ENV, allowQuickTunnelAcceptance)
    : null

  if (hasLegacySidecarConfig) {
    if (!env.CLIPROXY_SIDECAR_BASE_URL || !env.CLIPROXY_SIDECAR_TIMEOUT_MS || !env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST) {
      throw new Error('cliproxy sidecar config is incomplete')
    }

    if (env.NODE_ENV === 'production' && !env.CLIPROXY_SIDECAR_BEARER_TOKEN) {
      throw new Error('cliproxy sidecar bearer token is required in production')
    }

    return Object.freeze({
      baseUrl: parseSidecarBaseUrl(env.CLIPROXY_SIDECAR_BASE_URL, env.NODE_ENV, allowHttp),
      timeoutMs: env.CLIPROXY_SIDECAR_TIMEOUT_MS,
      authorizationUrlAllowlist: parseAuthorizationUrlAllowlist(env.CLIPROXY_AUTHORIZATION_URL_ALLOWLIST, env.NODE_ENV, allowHttp),
      ...(env.CLIPROXY_SIDECAR_BEARER_TOKEN ? { bearerToken: env.CLIPROXY_SIDECAR_BEARER_TOKEN } : {}),
      ...(cpaRouterBaseUrl ? { managementBaseUrl: cpaRouterBaseUrl, streamingBaseUrl: cpaRouterBaseUrl } : {}),
      ...(env.CPA_ROUTER_INTERNAL_BEARER_TOKEN
        ? { managementBearerToken: env.CPA_ROUTER_INTERNAL_BEARER_TOKEN, streamingBearerToken: env.CPA_ROUTER_INTERNAL_BEARER_TOKEN }
        : {}),
      ...(allowHttp ? { allowHttp: true } : {}),
    })
  }

  if (!cpaRouterBaseUrl || !env.CPA_ROUTER_INTERNAL_BEARER_TOKEN) {
    throw new Error('cpa-router runtime config is incomplete')
  }

  return Object.freeze({
    baseUrl: cpaRouterBaseUrl,
    timeoutMs: defaultCpaRouterTimeoutMs,
    authorizationUrlAllowlist: parseAuthorizationUrlAllowlist(defaultCpaRouterAuthorizationUrlAllowlist, env.NODE_ENV, false),
    managementBaseUrl: cpaRouterBaseUrl,
    managementBearerToken: env.CPA_ROUTER_INTERNAL_BEARER_TOKEN,
    streamingBaseUrl: cpaRouterBaseUrl,
    streamingBearerToken: env.CPA_ROUTER_INTERNAL_BEARER_TOKEN,
  })
}

function parseSidecarBaseUrl(baseUrl: string, nodeEnv: ParsedEnv['NODE_ENV'], allowHttp: boolean): string {
  const parsedUrl = new URL(baseUrl)

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('cliproxy sidecar base URL protocol is not supported')
  }

  if (parsedUrl.protocol === 'http:' && allowHttp && !isTrustedHttpSidecarHostname(parsedUrl.hostname)) {
    throw new Error('cliproxy sidecar base URL HTTP entries must target local or internal hosts')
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

function parseCpaRouterBaseUrl(
  baseUrl: string,
  allowPublicTunnel: boolean,
  nodeEnv: ParsedEnv['NODE_ENV'],
  allowQuickTunnelAcceptance: boolean,
): string {
  const parsedUrl = new URL(baseUrl)

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('cpa-router base URL protocol is not supported')
  }

  if (!isInternalCpaRouterHostname(parsedUrl.hostname) && !allowPublicTunnel) {
    throw new Error('cpa-router base URL must target an internal host')
  }

  if (!isInternalCpaRouterHostname(parsedUrl.hostname) && parsedUrl.protocol !== 'https:') {
    throw new Error('cpa-router public tunnel base URL must use HTTPS')
  }

  if (nodeEnv === 'production' && isCloudflareQuickTunnelHostname(parsedUrl.hostname) && !allowQuickTunnelAcceptance) {
    throw new Error('cpa-router quick Cloudflare tunnel is only allowed for temporary acceptance')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('cpa-router base URL cannot include credentials, query, or hash')
  }

  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('cpa-router base URL must not include a path')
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

  if (parsedUrl.protocol === 'http:' && !isLocalhost(parsedUrl.hostname)) {
    throw new Error('cliproxy authorization URL allowlist HTTP entries must target localhost')
  }

  if (parsedUrl.protocol === 'http:' && !allowHttp && nodeEnv === 'production') {
    throw new Error('cliproxy authorization URL allowlist HTTP entries are only allowed for local development')
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('cliproxy authorization URL allowlist entry cannot include credentials, query, or hash')
  }

  const pathPrefix = normalizeAuthorizationPathPrefix(parsedUrl.pathname)

  if (parsedUrl.protocol === 'http:' && pathPrefix === '/') {
    throw new Error('cliproxy authorization URL allowlist HTTP entries must include a non-root callback path')
  }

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

function normalizeAuthorizationPathPrefix(pathname: string): string {
  const normalizedPathname = pathname.replace(/\/{2,}/g, '/')
  const pathPrefix = normalizedPathname.replace(/\/+$/, '')

  return pathPrefix || '/'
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

function isInternalCpaRouterHostname(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()

  return normalizedHostname === 'cpa-router' || isLocalhost(normalizedHostname)
}

function isTrustedHttpSidecarHostname(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()

  return normalizedHostname === 'sidecar' || isInternalCpaRouterHostname(normalizedHostname)
}

function isCloudflareQuickTunnelHostname(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.trycloudflare.com')
}

function isLocalhost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}
