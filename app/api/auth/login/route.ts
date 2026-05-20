import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createUserAuthService } from '@/modules/auth/user-auth-service'
import { createSessionCookieValue, SESSION_COOKIE_MAX_AGE_SECONDS, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'
import type { Role } from '@/modules/auth/roles'

const LOGIN_RESPONSE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
})

export async function POST(request: NextRequest): Promise<NextResponse> {
  let pool: ReturnType<typeof createDatabasePool> | null = null

  try {
    const body = await request.json().catch(() => null)

    if (body === null || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'invalid_input' },
        { status: 400, headers: LOGIN_RESPONSE_HEADERS },
      )
    }

    const { email, password } = body as Record<string, unknown>

    if (!email || !password) {
      return NextResponse.json(
        { error: 'invalid_input' },
        { status: 400, headers: LOGIN_RESPONSE_HEADERS },
      )
    }

    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    const result = await withDatabaseClient(pool, async (client) => {
      const authService = createUserAuthService(client)
      return await authService.login(String(email), String(password))
    })

    const cookieValue = createSessionCookieValue(result.roles as readonly Role[], config.authSessionSecret, result.userId)
    const response = NextResponse.json(
      { userId: result.userId },
      { status: 200, headers: LOGIN_RESPONSE_HEADERS },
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
    if (isAuthError(error, 'invalid_credentials')) {
      return NextResponse.json(
        { error: 'invalid_credentials' },
        { status: 401, headers: LOGIN_RESPONSE_HEADERS },
      )
    }

    if (isAuthError(error, 'account_disabled')) {
      return NextResponse.json(
        { error: 'account_disabled' },
        { status: 403, headers: LOGIN_RESPONSE_HEADERS },
      )
    }

    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_auth_login_error',
        metadata: Object.freeze({ stage: 'request' }),
      })}\n`,
    )

    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: LOGIN_RESPONSE_HEADERS },
    )
  } finally {
    if (pool !== null) {
      await pool.end().catch(() => {
        process.stderr.write(
          `${createStructuredLog({
            level: 'warn',
            event: 'api_auth_login_pool_cleanup_failed',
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
