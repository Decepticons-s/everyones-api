import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createUserAuthService } from '@/modules/auth/user-auth-service'
import { createSessionCookieValue, SESSION_COOKIE_MAX_AGE_SECONDS, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import type { Role } from '@/modules/auth/roles'

const REGISTER_RESPONSE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
})

const DATABASE_UNAVAILABLE_ERROR_CODES = Object.freeze([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
])

export async function POST(request: NextRequest): Promise<NextResponse> {
  let pool: ReturnType<typeof createDatabasePool> | null = null

  try {
    const body = await request.json().catch(() => null)

    if (body === null || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'invalid_input', field: 'body' },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    const { email, password, displayName } = body as Record<string, unknown>

    if (typeof email !== 'string' || email.length === 0) {
      return NextResponse.json(
        { error: 'invalid_input', field: 'email' },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    if (typeof password !== 'string' || password.length === 0) {
      return NextResponse.json(
        { error: 'invalid_input', field: 'password' },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    if (typeof displayName !== 'string' || displayName.length === 0) {
      return NextResponse.json(
        { error: 'invalid_input', field: 'displayName' },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    const result = await withDatabaseClient(pool, async (client) => {
      const authService = createUserAuthService(client)
      return await authService.register(email, password, displayName)
    })

    const cookieValue = createSessionCookieValue(result.roles as readonly Role[], config.authSessionSecret, result.userId)
    const response = NextResponse.json(
      { userId: result.userId },
      { status: 201, headers: REGISTER_RESPONSE_HEADERS },
    )

    response.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      path: '/',
      maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    })

    return response
  } catch (error: unknown) {
    if (isAuthError(error, 'email_taken')) {
      return NextResponse.json(
        { error: 'email_taken' },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    if (isAuthError(error, 'invalid_input')) {
      const field = (error as Record<string, unknown>)['field']
      return NextResponse.json(
        { error: 'invalid_input', field },
        { status: 400, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    if (isDatabaseUnavailableError(error)) {
      process.stderr.write(
        `${createStructuredLog({
          level: 'warn',
          event: 'api_auth_register_database_unavailable',
          metadata: Object.freeze({ stage: 'database' }),
        })}\n`,
      )

      return NextResponse.json(
        { error: 'database_unavailable' },
        { status: 503, headers: REGISTER_RESPONSE_HEADERS },
      )
    }

    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_auth_register_error',
        metadata: Object.freeze({ stage: 'request' }),
      })}\n`,
    )

    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: REGISTER_RESPONSE_HEADERS },
    )
  } finally {
    if (pool !== null) {
      await pool.end().catch(() => {
        process.stderr.write(
          `${createStructuredLog({
            level: 'warn',
            event: 'api_auth_register_pool_cleanup_failed',
            metadata: Object.freeze({ stage: 'pool_end' }),
          })}\n`,
        )
      })
    }
  }
}

function isAuthError(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as Record<string, unknown>)['code'] === code
}

function isDatabaseUnavailableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }

  const code = (error as Record<string, unknown>)['code']

  return typeof code === 'string' && DATABASE_UNAVAILABLE_ERROR_CODES.includes(code)
}
