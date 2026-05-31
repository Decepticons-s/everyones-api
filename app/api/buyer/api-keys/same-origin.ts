import type { NextRequest } from 'next/server'

const SUPPORTED_ORIGIN_PROTOCOLS = Object.freeze(['http:', 'https:'])
const TRUSTED_ORIGINS_ENV = 'BUYER_API_KEY_TRUSTED_ORIGINS'
const LOCAL_DEV_ORIGINS = Object.freeze(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost'])

export function isSameOriginRequest(request: NextRequest): boolean {
  let origin = normalizeOrigin(request.headers.get('origin'))

  if (origin === null) {
    const referer = request.headers.get('referer')
    if (referer !== null) {
      try {
        origin = new URL(referer).origin
      } catch {
        return false
      }
    }
  }

  if (origin === null) {
    return false
  }

  const requestUrl = new URL(request.url)

  if (origin === requestUrl.origin) {
    return true
  }

  return isTrustedAppOrigin(origin)
}

function isTrustedAppOrigin(origin: string): boolean {
  const configuredAppOrigin = getConfiguredAppOrigin()

  if (configuredAppOrigin !== null && origin === configuredAppOrigin) {
    return true
  }

  if (getTrustedOrigins().includes(origin)) {
    return true
  }

  if (process.env.NODE_ENV !== 'production' && LOCAL_DEV_ORIGINS.includes(origin)) {
    return true
  }

  return false
}

function getTrustedOrigins(): readonly string[] {
  return Object.freeze(
    (process.env[TRUSTED_ORIGINS_ENV] ?? '')
      .split(',')
      .map((trustedOrigin) => normalizeOrigin(trustedOrigin.trim()))
      .filter((trustedOrigin): trustedOrigin is string => trustedOrigin !== null),
  )
}

function getConfiguredAppOrigin(): string | null {
  const value = process.env.APP_ORIGIN?.trim()

  if (!value) {
    return null
  }

  try {
    const url = new URL(value)
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '' && url.pathname !== '/')) {
      return null
    }
    return url.origin
  } catch {
    return null
  }
}


function normalizeOrigin(value: string | null): string | null {
  if (value === null) {
    return null
  }

  try {
    const parsedUrl = new URL(value)

    if (!SUPPORTED_ORIGIN_PROTOCOLS.includes(parsedUrl.protocol)) {
      return null
    }

    return parsedUrl.origin
  } catch {
    return null
  }
}
