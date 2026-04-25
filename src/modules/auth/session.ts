import { createHmac, timingSafeEqual } from 'node:crypto'

import type { Role } from './roles'
import { normalizeRoles, parseRoles } from './roles'

export const SESSION_COOKIE_NAME = 'everyones_api_session'

export type AuthSession = Readonly<{
  roles: readonly Role[]
}>

type SessionPayload = Readonly<{
  roles: readonly Role[]
}>

const emptySession: AuthSession = Object.freeze({ roles: Object.freeze([]) })

export function getSessionSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const secret = env.AUTH_SESSION_SECRET

  if (!secret || secret.length < 32) {
    return undefined
  }

  return secret
}

export function createSessionCookieValue(roles: readonly Role[], secret: string): string {
  const payload = Buffer.from(JSON.stringify({ roles: normalizeRoles(roles) } satisfies SessionPayload), 'utf8').toString('base64url')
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
    const roles = Array.isArray(parsedPayload.roles) ? parseRoles(parsedPayload.roles.join(',')) : []

    return Object.freeze({ roles: Object.freeze(roles) })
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
