import { NextResponse, type NextRequest } from 'next/server'

import { canAccessPath } from '@/modules/auth/roles'
import { getSessionSecret, readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'

export function proxy(request: NextRequest) {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (canAccessPath(request.nextUrl.pathname, session.roles)) {
    return NextResponse.next()
  }

  if (session.roles.length === 0) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.redirect(new URL('/forbidden', request.url))
}

export const config = {
  matcher: ['/buyer/:path*', '/supplier/:path*', '/admin/:path*'],
}
