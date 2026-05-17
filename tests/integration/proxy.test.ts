import { NextRequest } from 'next/server'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { createSessionCookieValue, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { proxy } from '../../proxy'

const sessionSecret = 'a'.repeat(32)

function createRequest(pathname: string, cookieValue?: string): NextRequest {
  return new NextRequest(`http://localhost${pathname}`, {
    headers: cookieValue ? { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } : undefined,
  })
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('role proxy', () => {
  test('redirects unauthenticated protected requests to login', () => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)

    const response = proxy(createRequest('/dashboard'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost/login')
  })

  test('rejects forged plaintext role cookies', () => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)

    const response = proxy(createRequest('/admin', 'admin'))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost/login')
  })

  test('redirects wrong signed role to forbidden', () => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret)

    const response = proxy(createRequest('/admin', cookieValue))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost/forbidden')
  })

  test('allows matching signed role', () => {
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    const cookieValue = createSessionCookieValue(['supplier'], sessionSecret)

    const response = proxy(createRequest('/dashboard', cookieValue))

    expect(response.status).toBe(200)
  })
})
