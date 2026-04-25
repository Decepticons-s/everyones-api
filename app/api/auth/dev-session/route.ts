import { NextResponse, type NextRequest } from 'next/server'

import { parseRoles } from '@/modules/auth/roles'
import { createSessionCookieValue, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'

export function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const sessionSecret = getSessionSecret()

  if (!sessionSecret) {
    return NextResponse.json({ error: 'session_secret_not_configured' }, { status: 503 })
  }

  const roles = parseRoles(request.nextUrl.searchParams.get('roles') ?? undefined)
  const response = NextResponse.json({ roles })

  response.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(roles, sessionSecret), {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
  })

  return response
}
