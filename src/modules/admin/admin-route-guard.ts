import { timingSafeEqual } from 'node:crypto'

export type AdminGuardErrorCode = 'unauthorized'

export type AdminGuardErrorResponse = Readonly<{
  success: false
  data: null
  error: AdminGuardErrorCode
}>

export type AdminRouteAuthorizationResult = Readonly<{ ok: true }> | Readonly<{ ok: false; response: AdminGuardErrorResponse }>

export type ParsedAdminBearerAuthorization = Readonly<{ token: string }> | undefined

export type VerifyAdminRouteAuthorizationInput = Readonly<{
  authorizationHeader: string | undefined
  adminTriggerToken: string | undefined
}>

export function verifyAdminRouteAuthorization(input: VerifyAdminRouteAuthorizationInput): AdminRouteAuthorizationResult {
  const configuredToken = input.adminTriggerToken?.trim()

  if (!configuredToken) {
    return createDeniedResult('unauthorized')
  }

  const parsedAuthorization = parseAdminBearerAuthorization(input.authorizationHeader)

  if (!parsedAuthorization) {
    return createDeniedResult('unauthorized')
  }

  if (!tokensMatch(parsedAuthorization.token, configuredToken)) {
    return createDeniedResult('unauthorized')
  }

  return Object.freeze({ ok: true })
}

export function parseAdminBearerAuthorization(authorizationHeader: string | undefined): ParsedAdminBearerAuthorization {
  if (!authorizationHeader) {
    return undefined
  }

  const parts = authorizationHeader.trim().split(/\s+/)

  if (parts.length !== 2) {
    return undefined
  }

  const [scheme, token] = parts

  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return undefined
  }

  return Object.freeze({ token })
}

function tokensMatch(requestToken: string, configuredToken: string): boolean {
  const requestBuffer = Buffer.from(requestToken)
  const configuredBuffer = Buffer.from(configuredToken)

  if (requestBuffer.length !== configuredBuffer.length) {
    return false
  }

  return timingSafeEqual(requestBuffer, configuredBuffer)
}

function createDeniedResult(error: AdminGuardErrorCode): AdminRouteAuthorizationResult {
  return Object.freeze({
    ok: false,
    response: Object.freeze({
      success: false,
      data: null,
      error,
    }),
  })
}
