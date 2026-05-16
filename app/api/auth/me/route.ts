import { NextResponse, type NextRequest } from 'next/server'

import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'

export function GET(request: NextRequest): NextResponse {
  const sessionSecret = getSessionSecret()
  const cookieValue = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const session = readSessionCookie(cookieValue, sessionSecret)

  if (session.roles.length === 0) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })
  }

  return NextResponse.json({ roles: session.roles }, { status: 200 })
}
