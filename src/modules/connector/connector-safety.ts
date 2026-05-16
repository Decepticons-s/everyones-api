const redactedValue = '[redacted]'
const connectorSecretAliases = Object.freeze([
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'refresh-token',
  'authorization',
  'authorizationHeader',
  'cookie',
  'setCookie',
  'set-cookie',
  'set_cookie',
  'apiKey',
  'api_key',
  'xApiKey',
  'x-api-key',
  'x_api_key',
  'idToken',
  'id_token',
  'id-token',
  'clientSecret',
  'client_secret',
  'client-secret',
  'token',
  'secret',
  'connectorAccountRef',
  'encryptedCredentialRef',
  'credentialRef',
  'connectorSessionRef',
  'completionReservationToken',
  'completionReservedUntil',
  'completion_reserved_until',
  'completion-reserved-until',
  'connector-account-ref',
  'encrypted-credential-ref',
  'credential-ref',
  'connector-session-ref',
  'completion-reservation-token',
  'connector_account_ref',
  'encrypted_credential_ref',
  'credential_ref',
  'connector_session_ref',
  'completion_reservation_token',
])
const safeMessageOnlySecretAliases = Object.freeze([
  'api-key',
  'connectorAccountRef',
  'encryptedCredentialRef',
  'credentialRef',
  'connectorSessionRef',
  'completionReservationToken',
  'completionReservedUntil',
  'completion_reserved_until',
  'completion-reserved-until',
  'connector-account-ref',
  'encrypted-credential-ref',
  'credential-ref',
  'connector-session-ref',
  'completion-reservation-token',
  'connector_account_ref',
  'encrypted_credential_ref',
  'credential_ref',
  'connector_session_ref',
  'completion_reservation_token',
])

const secretKeyPattern = new RegExp(`^(?:${buildAliasAlternation(connectorSecretAliases)})$`, 'i')
const blockedPublicSidecarPrefixes = Object.freeze(['/api/management', '/management', '/dashboard', '/debug', '/metrics'])
const localAuthorizationHosts: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const maxPathDecodeSteps = 5
const safeMessageSecretAliases = Object.freeze([...connectorSecretAliases, ...safeMessageOnlySecretAliases])
const safeMessageSecretPattern = new RegExp(
  `(^|[^A-Za-z0-9_-])((?:"(?:${buildAliasAlternation(safeMessageSecretAliases)})")|(?:${buildAliasAlternation(safeMessageSecretAliases)}))(?![A-Za-z0-9_-])\\s*[:=]\\s*(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|Bearer\\s+[^\\s,]+|[^\\s",&]+)`,
  'gi',
)
const encodedPairBoundaryPattern = '(?:%26|%3[fF]|%23|%25(?:25)*(?:26|3[fF]|23))'
const encodedPairSeparatorPattern = '(?:%3[dD]|%25(?:25)*3[dD])'
const encodedPairKeyPattern = '(?:(?:%[0-9a-fA-F]{2})(?:[0-9a-fA-F]{2})?|[A-Za-z0-9_-])+?'
const safeMessageEncodedUrlPairPattern = new RegExp(
  `(^|${encodedPairBoundaryPattern})(${encodedPairKeyPattern})(${encodedPairSeparatorPattern}).*?(?=${encodedPairBoundaryPattern}|\\s|$)`,
  'gi',
)
const safeMessageSecretAliasSet: ReadonlySet<string> = new Set(safeMessageSecretAliases.map((alias) => alias.toLowerCase()))
const maxSafeMessageAliasDecodeSteps = 5

export type ConnectorAuthorizationUrlPolicy = Readonly<{
  allowedHttpsHosts: readonly string[]
  allowLocalHttp: boolean
}>

type JsonSafeValue = string | number | boolean | null | readonly JsonSafeValue[] | { readonly [key: string]: JsonSafeValue }

export function redactConnectorSecrets(value: unknown): JsonSafeValue {
  if (Array.isArray(value)) {
    return value.map((item) => redactConnectorSecrets(item))
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entryValue]) => [key, secretKeyPattern.test(key) ? redactedValue : redactConnectorSecrets(entryValue)]),
    )
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value
  }

  return null
}

export function assertPublicSidecarPath(pathname: string): void {
  for (const canonicalPath of getCanonicalPathCandidates(pathname)) {
    if (isBlockedPublicSidecarPath(canonicalPath)) {
      throw new Error('cliproxy_management_endpoint_not_public')
    }
  }
}

export function assertSafeConnectorAuthorizationUrl(authorizationUrl: string, policy: ConnectorAuthorizationUrlPolicy): void {
  const parsedUrl = parseConnectorAuthorizationUrl(authorizationUrl)
  const hasEmbeddedUserInfo = parsedUrl.username.length > 0 || parsedUrl.password.length > 0
  if (hasEmbeddedUserInfo) {
    throw new Error('supplier_connector_authorization_url_not_allowed')
  }

  const allowedHttpsHosts = new Set(policy.allowedHttpsHosts.map((host) => host.trim().toLowerCase()))
  const hostname = parsedUrl.hostname.toLowerCase()
  const isAllowedHttpsUrl = parsedUrl.protocol === 'https:' && allowedHttpsHosts.has(hostname)
  const isAllowedLocalUrl = policy.allowLocalHttp && parsedUrl.protocol === 'http:' && localAuthorizationHosts.has(hostname)

  if (!isAllowedHttpsUrl && !isAllowedLocalUrl) {
    throw new Error('supplier_connector_authorization_url_not_allowed')
  }

  assertPublicSidecarPath(parsedUrl.pathname)
}

export function scrubSafeConnectorMessage(message: string): string {
  const redactedPlainMessage = message.replace(safeMessageSecretPattern, '$1$2=[redacted]')

  return redactedPlainMessage.replace(safeMessageEncodedUrlPairPattern, replaceEncodedSafeMessageSecret)
}

function replaceEncodedSafeMessageSecret(match: string, prefix: string, rawKey: string, separator: string): string {
  const decodedKey = decodeSafeMessageAlias(rawKey)
  if (!decodedKey || !safeMessageSecretAliasSet.has(decodedKey.toLowerCase())) {
    return match
  }

  return `${prefix}${rawKey}${separator}${redactedValue}`
}

function parseConnectorAuthorizationUrl(authorizationUrl: string): URL {
  try {
    return new URL(authorizationUrl)
  } catch {
    throw new Error('supplier_connector_authorization_url_not_allowed')
  }
}

function getCanonicalPathCandidates(pathname: string): readonly string[] {
  const candidates = new Set<string>()
  let currentPath = pathname.startsWith('/') ? pathname : `/${pathname}`

  for (let decodeCount = 0; decodeCount < maxPathDecodeSteps; decodeCount += 1) {
    candidates.add(normalizeSlashes(currentPath))
    candidates.add(canonicalizePathname(currentPath))

    const decodedPath = decodePathname(currentPath)
    if (decodedPath === currentPath) {
      return Object.freeze([...candidates])
    }

    currentPath = decodedPath
  }

  throw new Error('cliproxy_management_endpoint_not_public')
}

function canonicalizePathname(pathname: string): string {
  const prefixedPathname = normalizeSlashes(pathname)

  return new URL(`http://localhost${prefixedPathname}`).pathname
}

function normalizeSlashes(pathname: string): string {
  const slashNormalizedPath = pathname.replaceAll('\\', '/').replace(/\/{2,}/g, '/')

  return slashNormalizedPath.startsWith('/') ? slashNormalizedPath : `/${slashNormalizedPath}`
}

function isBlockedPublicSidecarPath(pathname: string): boolean {
  const lowerCasePathname = pathname.toLowerCase()

  return blockedPublicSidecarPrefixes.some((prefix) => lowerCasePathname === prefix || lowerCasePathname.startsWith(`${prefix}/`))
}

function decodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname)
  } catch {
    throw new Error('cliproxy_management_endpoint_not_public')
  }
}

function decodeSafeMessageAlias(rawKey: string): string | null {
  let currentAlias = rawKey

  for (let decodeCount = 0; decodeCount < maxSafeMessageAliasDecodeSteps; decodeCount += 1) {
    const decodedAlias = tryDecodeURIComponent(currentAlias)
    if (decodedAlias === null) {
      return null
    }

    if (decodedAlias === currentAlias) {
      return currentAlias
    }

    currentAlias = decodedAlias
  }

  return currentAlias
}

function tryDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function buildAliasAlternation(aliases: readonly string[]): string {
  return aliases.map((alias) => escapeRegex(alias)).join('|')
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
