import type { NextRequest } from 'next/server'

import { getSessionSecret, readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'

export type AdminSessionResult =
  | Readonly<{ ok: true; adminUserId: string }>
  | Readonly<{ ok: false; status: 401 | 403; error: string }>

export function resolveAdminSession(request: NextRequest): AdminSessionResult {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (session.roles.length === 0 || !session.userId) {
    return Object.freeze({ ok: false as const, status: 401 as const, error: 'unauthenticated' })
  }

  if (!session.roles.includes('admin')) {
    return Object.freeze({ ok: false as const, status: 403 as const, error: 'admin_role_required' })
  }

  return Object.freeze({ ok: true as const, adminUserId: session.userId })
}
