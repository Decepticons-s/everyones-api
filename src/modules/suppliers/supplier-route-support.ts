import type { AppConfig } from '@/config/env'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import type { AuthorizationUrlAllowlistEntry } from '@/modules/connector/cliproxy-sidecar-connector'
import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import type { ConnectorAuthorizationUrlPolicy } from '@/modules/connector/connector-safety'
import { createUnavailableSupplierConnector } from '@/modules/connector/unavailable-supplier-connector'
import type { SupplierConnector } from '@/modules/connector/supplier-connector'

type RequestCookies = Readonly<{ get: (name: string) => { value: string } | undefined }>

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

/**
 * Derives the supplier-service authorization-URL policy from the connector
 * allowlist so both validation layers trust the same set of OAuth hosts.
 */
export function deriveAuthorizationUrlPolicy(
  allowlist: readonly AuthorizationUrlAllowlistEntry[],
): ConnectorAuthorizationUrlPolicy {
  const allowedHttpsHosts = new Set<string>()
  let allowLocalHttp = false

  for (const entry of allowlist) {
    if (entry.protocol === 'https:') {
      allowedHttpsHosts.add(entry.hostname)
    } else {
      allowLocalHttp = true
    }
  }

  return Object.freeze({
    allowedHttpsHosts: Object.freeze([...allowedHttpsHosts]),
    allowLocalHttp,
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
      authorizationUrlPolicy: Object.freeze({ allowedHttpsHosts: Object.freeze([]), allowLocalHttp: false }),
    })
  }

  return Object.freeze({
    connector: createCLIProxySidecarConnector({ config: config.cliproxySidecar }),
    authorizationUrlPolicy: deriveAuthorizationUrlPolicy(config.cliproxySidecar.authorizationUrlAllowlist),
  })
}
