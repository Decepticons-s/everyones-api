import { describe, expect, test } from 'vitest'

import { createSessionCookieValue, getSessionSecret, readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'

const sessionSecret = 'a'.repeat(32)

describe('session helpers', () => {
  test('uses the stable signed session cookie name', () => {
    expect(SESSION_COOKIE_NAME).toBe('everyones_api_session')
  })

  test('creates and reads immutable signed session roles', () => {
    const cookieValue = createSessionCookieValue(['buyer', 'supplier'], sessionSecret)
    const session = readSessionCookie(cookieValue, sessionSecret)

    expect(cookieValue).toContain('.')
    expect(session.roles).toEqual(['buyer', 'supplier'])
    expect(Object.isFrozen(session)).toBe(true)
    expect(Object.isFrozen(session.roles)).toBe(true)
  })

  test('rejects forged plaintext role cookies', () => {
    expect(readSessionCookie('admin', sessionSecret).roles).toEqual([])
  })

  test('rejects signed cookies with wrong secret', () => {
    const cookieValue = createSessionCookieValue(['admin'], sessionSecret)

    expect(readSessionCookie(cookieValue, 'b'.repeat(32)).roles).toEqual([])
  })

  test('returns no roles for missing cookie or missing secret', () => {
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret)

    expect(readSessionCookie(undefined, sessionSecret).roles).toEqual([])
    expect(readSessionCookie(cookieValue, undefined).roles).toEqual([])
  })

  test('requires a minimum secret length', () => {
    expect(getSessionSecret({ AUTH_SESSION_SECRET: 'short' } as unknown as NodeJS.ProcessEnv)).toBeUndefined()
    expect(getSessionSecret({ AUTH_SESSION_SECRET: sessionSecret } as unknown as NodeJS.ProcessEnv)).toBe(sessionSecret)
  })
})
