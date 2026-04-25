import { NextRequest } from 'next/server'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { GET } from '../../app/api/auth/dev-session/route'

const sessionSecret = 'a'.repeat(32)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('dev session API', () => {
  test('sets normalized signed role session cookie in development', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    const request = new NextRequest('http://localhost/api/auth/dev-session?roles=supplier,buyer,unknown')

    const response = GET(request)
    const body = await response.json()
    const cookieValue = response.cookies.get(SESSION_COOKIE_NAME)?.value

    expect(body).toEqual({ roles: ['buyer', 'supplier'] })
    expect(cookieValue).toBeDefined()
    expect(readSessionCookie(cookieValue, sessionSecret).roles).toEqual(['buyer', 'supplier'])
  })

  test('is disabled outside development and test', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
    const request = new NextRequest('http://localhost/api/auth/dev-session?roles=admin')

    const response = GET(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  test('fails closed when session secret is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('AUTH_SESSION_SECRET', 'short')
    const request = new NextRequest('http://localhost/api/auth/dev-session?roles=admin')

    const response = GET(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ error: 'session_secret_not_configured' })
  })
})
