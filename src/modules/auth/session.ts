import { createHmac, timingSafeEqual } from 'node:crypto'

import type { Role } from './roles'
import { normalizeRoles, parseRoles } from './roles'

export const SESSION_COOKIE_NAME = 'everyones_api_session'
export const SESSION_COOKIE_TTL_MS = 8 * 60 * 60 * 1000
export const SESSION_COOKIE_MAX_AGE_SECONDS = SESSION_COOKIE_TTL_MS / 1000

export type AuthSession = Readonly<{
  roles: readonly Role[]
  userId: string | null
}>

type SessionPayload = Readonly<{
  roles: readonly Role[]
  exp: number
  userId?: string
}>

const emptySession: AuthSession = Object.freeze({ roles: Object.freeze([]), userId: null })

export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const secret = env.AUTH_SESSION_SECRET

  if (!secret || secret.length < 32) {
    return undefined
  }

  return secret
}

export function createSessionCookieValue(roles: readonly Role[], secret: string, userId?: string | null): string {
  const sessionPayload: SessionPayload = {
    roles: normalizeRoles(roles),
    exp: Date.now() + SESSION_COOKIE_TTL_MS,
    ...(userId ? { userId } : {}),
  }
  const payload = Buffer.from(JSON.stringify(sessionPayload), 'utf8').toString('base64url')
  const signature = signPayload(payload, secret)

  return `${payload}.${signature}`
}

export function readSessionCookie(value: string | undefined, secret: string | undefined): AuthSession {
  if (!value || !secret) {
    return emptySession
  }

  const [payload, signature, extra] = value.split('.')

  if (!payload || !signature || extra !== undefined || !hasValidSignature(payload, signature, secret)) {
    return emptySession
  }

  try {
    const parsedPayload = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<SessionPayload>

    const expiresAt = parsedPayload.exp

    if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      return emptySession
    }

    const roles = Array.isArray(parsedPayload.roles) ? parseRoles(parsedPayload.roles.join(',')) : []
    const userId = typeof parsedPayload.userId === 'string' && parsedPayload.userId.length > 0 ? parsedPayload.userId : null

    return Object.freeze({ roles: Object.freeze(roles), userId })
  } catch {
    return emptySession
  }
}

function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

function hasValidSignature(payload: string, signature: string, secret: string): boolean {
  const expectedSignature = signPayload(payload, secret)
  const signatureBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expectedSignature)

  if (signatureBuffer.length !== expectedBuffer.length) {
    return false
  }

  return timingSafeEqual(signatureBuffer, expectedBuffer)
}
