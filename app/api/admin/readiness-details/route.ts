import { createHash } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG } from '@/modules/admin/admin-manual-route-rate-limit-config'
import { toAdminReadinessDetails, type AdminReadinessDetails } from '@/modules/admin/admin-readiness-details'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { getReadiness } from '@/modules/health/readiness'
import { createStructuredLog } from '@/modules/observability/logger'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: AdminReadinessDetails }>
type AdminSessionResult =
  | Readonly<{ ok: true; rateLimitKey: string }>
  | Readonly<{ ok: false; status: 401 | 403; error: string }>

const ADMIN_READINESS_DETAILS_ROUTE_SESSION_KEY_PREFIX = 'admin-readiness-details:session:'
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

const adminReadinessDetailsRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter(
  ADMIN_MANUAL_ROUTE_AUTHORIZED_RATE_LIMIT_CONFIG,
)

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sessionResult = resolveAdminSession(request)

  if (!sessionResult.ok) {
    return createFailureResponse(sessionResult.status, sessionResult.error)
  }

  if (!adminReadinessDetailsRateLimiter.shouldAllowByKey(sessionResult.rateLimitKey)) {
    return createFailureResponse(429, 'rate_limited')
  }

  try {
    const readiness = await getReadiness()
    return createSuccessResponse(toAdminReadinessDetails(readiness))
  } catch (error) {
    writeStructuredRouteLog('error', 'api_admin_readiness_details_upstream_unavailable', Object.freeze({ errorName: getErrorName(error) }))
    return createFailureResponse(503, 'upstream_unavailable')
  }
}

function resolveAdminSession(request: NextRequest): AdminSessionResult {
  const sessionCookieValue = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const session = readSessionCookie(sessionCookieValue, getSessionSecret())

  if (!sessionCookieValue || session.roles.length === 0 || !session.userId) {
    return Object.freeze({ ok: false as const, status: 401 as const, error: 'unauthenticated' })
  }

  if (!session.roles.includes('admin')) {
    return Object.freeze({ ok: false as const, status: 403 as const, error: 'admin_role_required' })
  }

  return Object.freeze({ ok: true as const, rateLimitKey: getSessionRateLimitKey(sessionCookieValue) })
}

function getSessionRateLimitKey(sessionCookieValue: string): string {
  return `${ADMIN_READINESS_DETAILS_ROUTE_SESSION_KEY_PREFIX}${createHash('sha256').update(sessionCookieValue).digest('hex')}`
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}

function createSuccessResponse(data: AdminReadinessDetails): NextResponse<ApiSuccess> {
  return NextResponse.json(Object.freeze({ success: true, data }), { status: 200, headers: PRIVATE_NO_STORE_HEADERS })
}

function writeStructuredRouteLog(level: 'error', event: string, metadata: Readonly<Record<string, unknown>>): void {
  process.stderr.write(`${createStructuredLog(Object.freeze({ level, event, metadata }))}\n`)
}

function getErrorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name
  }

  return 'UnknownError'
}

export function resetAdminReadinessDetailsRateLimitStateForTests(): void {
  adminReadinessDetailsRateLimiter.reset()
}
