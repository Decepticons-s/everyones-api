import { createHash } from 'node:crypto'

import type { AppConfig } from '@/config/env'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { AuthorizationUrlAllowlistEntry } from '@/modules/connector/cliproxy-sidecar-connector'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import type { ConnectorAuthorizationUrlPolicy } from '@/modules/connector/connector-safety'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import type { SupplierConnector } from '@/modules/connector/supplier-connector'
import { createStructuredLog } from '@/modules/observability/logger'
import { checkRedisFixedWindowRateLimit } from '@/modules/rate-limit/redis-fixed-window-rate-limiter'

type RequestCookies = Readonly<{ get: (name: string) => { value: string } | undefined }>

const SUPPLIER_CONNECTION_ROUTE_LIMIT_WINDOW_MS = 60_000
const SUPPLIER_CONNECTION_ROUTE_MAX_REQUESTS_PER_WINDOW = 8
const SUPPLIER_CONNECTION_ROUTE_SESSION_KEY_PREFIX = 'supplier-connections:session:'

export type SupplierSession = Readonly<{ supplierUserId: string }>

export type SupplierSessionResult =
  | Readonly<{ ok: true; session: SupplierSession }>
  | Readonly<{ ok: false; status: 401 | 403; error: string }>

/**
 * Resolves the signed session cookie and requires an authenticated user that
 * holds the supplier role. The cookie carries the user id so supplier-scoped
 * operations can attribute work without a second round trip.
 */
export function resolveSupplierSession(cookies: RequestCookies): SupplierSessionResult {
  const session = readSessionCookie(cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (session.roles.length === 0 || !session.userId) {
    return Object.freeze({ ok: false as const, status: 401 as const, error: 'unauthenticated' })
  }

  if (!session.roles.includes('supplier')) {
    return Object.freeze({ ok: false as const, status: 403 as const, error: 'supplier_role_required' })
  }

  return Object.freeze({ ok: true as const, session: Object.freeze({ supplierUserId: session.userId }) })
}

export async function shouldAllowSupplierConnectionMutation(config: AppConfig, supplierUserId: string): Promise<boolean> {
  try {
    return await checkRedisFixedWindowRateLimit({
      redisUrl: config.redisUrl,
      key: getSupplierConnectionMutationRateLimitKey(supplierUserId),
      windowMs: SUPPLIER_CONNECTION_ROUTE_LIMIT_WINDOW_MS,
      maxRequestsPerWindow: SUPPLIER_CONNECTION_ROUTE_MAX_REQUESTS_PER_WINDOW,
    })
  } catch (error) {
    writeStructuredRouteLog('warn', 'api_suppliers_connections_rate_limiter_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return false
  }
}

function getSupplierConnectionMutationRateLimitKey(supplierUserId: string): string {
  return `${SUPPLIER_CONNECTION_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(supplierUserId).digest('hex')}`
}

function writeStructuredRouteLog(level: 'warn' | 'error', event: string, metadata: Readonly<Record<string, unknown>>): void {
  const line = createStructuredLog({ level, event, metadata })
  process.stderr.write(`${line}\n`)
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'non_error'
}

/**
 * Derives the supplier-service authorization-URL policy from the connector
 * allowlist so both validation layers trust the same authorization URLs.
 */
export function deriveAuthorizationUrlPolicy(
  allowlist: readonly AuthorizationUrlAllowlistEntry[],
): ConnectorAuthorizationUrlPolicy {
  return Object.freeze({
    allowedEntries: Object.freeze(
      allowlist.map((entry) =>
        Object.freeze({
          protocol: entry.protocol,
          hostname: entry.hostname,
          ...(entry.port ? { port: entry.port } : {}),
          pathPrefix: entry.pathPrefix,
        }),
      ),
    ),
  })
}

export type SupplierConnectorContext = Readonly<{
  connector: SupplierConnector
  authorizationUrlPolicy: ConnectorAuthorizationUrlPolicy
}>

export function createSupplierConnectorContext(config: AppConfig): SupplierConnectorContext {
  if (!config.cliproxySidecar) {
    return Object.freeze({
      connector: createUnavailableSupplierConnector(),
      authorizationUrlPolicy: Object.freeze({ allowedEntries: Object.freeze([]) }),
    })
  }

  return Object.freeze({
    connector: createCLIProxySidecarConnector({ config: config.cliproxySidecar }),
    authorizationUrlPolicy: deriveAuthorizationUrlPolicy(config.cliproxySidecar.authorizationUrlAllowlist),
  })
}
