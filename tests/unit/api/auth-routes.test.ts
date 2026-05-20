import { NextRequest } from 'next/server'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { SESSION_COOKIE_NAME } from '@/modules/auth/session'

const sessionSecret = 'a'.repeat(32)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
  vi.unmock('@/modules/database/postgres')
})

function makeEnv(): void {
  vi.stubEnv('DATABASE_URL', 'postgres://localhost/test')
  vi.stubEnv('REDIS_URL', 'redis://localhost')
  vi.stubEnv('AUTH_SESSION_SECRET', sessionSecret)
  vi.stubEnv('NODE_ENV', 'test')
}

describe('POST /api/auth/logout', () => {
  test('clears the session cookie and returns ok', async () => {
    const { POST } = await import('../../../app/api/auth/logout/route')
    const response = POST()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ ok: true })

    const cookie = response.cookies.get(SESSION_COOKIE_NAME)

    expect(cookie).toBeDefined()
    expect(cookie?.value).toBe('')
  })
})

describe('GET /api/auth/me', () => {
  test('returns 401 when no session cookie is present', async () => {
    makeEnv()
    const { GET } = await import('../../../app/api/auth/me/route')
    const request = new NextRequest('http://localhost/api/auth/me')
    const response = GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ error: 'unauthenticated' })
  })

  test('returns 401 when session cookie has invalid signature', async () => {
    makeEnv()
    const { GET } = await import('../../../app/api/auth/me/route')
    const request = new NextRequest('http://localhost/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=tampered.payload` },
    })
    const response = GET(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toEqual({ error: 'unauthenticated' })
  })

  test('returns 200 with roles when valid session cookie is present', async () => {
    makeEnv()

    const { createSessionCookieValue } = await import('@/modules/auth/session')
    const cookieValue = createSessionCookieValue(['buyer'], sessionSecret)

    const { GET } = await import('../../../app/api/auth/me/route')
    const request = new NextRequest('http://localhost/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    })
    const response = GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ roles: ['buyer'] })
  })
})

describe('POST /api/auth/register', () => {
  test('returns 400 when body is missing required fields', async () => {
    makeEnv()
    const { POST } = await import('../../../app/api/auth/register/route')
    const request = new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com' }),
    })
    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toBe('invalid_input')
  })

  test('returns 400 for malformed JSON body', async () => {
    makeEnv()
    const { POST } = await import('../../../app/api/auth/register/route')
    const request = new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })
    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  test('returns 400 when fields are not strings', async () => {
    makeEnv()
    const { POST } = await import('../../../app/api/auth/register/route')
    const request = new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ['user@example.com'], password: 'password123', displayName: 'Test' }),
    })
    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ error: 'invalid_input', field: 'email' })
  })

  test('returns 503 when database connection is refused', async () => {
    makeEnv()

    vi.doMock('@/modules/database/postgres', async (importOriginal) => {
      const original = await importOriginal<typeof import('@/modules/database/postgres')>()
      return {
        ...original,
        withDatabaseClient: vi.fn().mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })),
      }
    })

    const { POST } = await import('../../../app/api/auth/register/route')
    const request = new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', password: 'password123', displayName: 'Test' }),
    })
    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ error: 'database_unavailable' })
  })

  test('returns 500 when an unexpected database error occurs', async () => {
    makeEnv()

    vi.doMock('@/modules/database/postgres', async (importOriginal) => {
      const original = await importOriginal<typeof import('@/modules/database/postgres')>()
      return {
        ...original,
        withDatabaseClient: vi.fn().mockRejectedValue(new Error('unexpected db error')),
      }
    })

    const { POST } = await import('../../../app/api/auth/register/route')
    const request = new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', password: 'password123', displayName: 'Test' }),
    })
    const response = await POST(request)

    expect(response.status).toBe(500)
  })
})

describe('POST /api/auth/login', () => {
  test('returns 400 when body is missing required fields', async () => {
    makeEnv()
    const { POST } = await import('../../../app/api/auth/login/route')
    const request = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com' }),
    })
    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  test('returns 400 for malformed JSON body', async () => {
    makeEnv()
    const { POST } = await import('../../../app/api/auth/login/route')
    const request = new NextRequest('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })
    const response = await POST(request)

    expect(response.status).toBe(400)
  })
})
