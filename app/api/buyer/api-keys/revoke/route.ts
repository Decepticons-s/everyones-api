import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { getSessionSecret, readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

import { shouldAllowBuyerApiKeyManagementRequest } from '../route-rate-limit'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type RevokeSuccess = Readonly<{ success: true; data: Readonly<{ revoked: true }> }>
type RevokeInputResult = Readonly<{ ok: true; keyId: string }> | Readonly<{ ok: false; error: 'invalid_json' | 'invalid_key_id' }>

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

export async function POST(request: NextRequest): Promise<NextResponse> {
  const buyerUserId = getSessionBuyerUserId(request)

  if (!buyerUserId) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (!isSameOriginRequest(request)) {
    return createFailureResponse(403, 'origin_not_allowed')
  }

  const input = await readRevokeInput(request)

  if (!input.ok) {
    return createFailureResponse(400, input.error)
  }

  let config: ReturnType<typeof loadConfig>

  try {
    config = loadConfig()
  } catch {
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowBuyerApiKeyManagementRequest(config, buyerUserId, 'write'))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createBuyerApiKeyRepository(client)
      const revoked = await repository.revokeForBuyer(Object.freeze({ buyerUserId, keyId: input.keyId }))

      if (!revoked) {
        return createFailureResponse(404, 'key_not_found')
      }

      return NextResponse.json(Object.freeze({ success: true, data: Object.freeze({ revoked: true }) }) satisfies RevokeSuccess, {
        status: 200,
        headers: PRIVATE_NO_STORE_HEADERS,
      })
    })
  } catch {
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      // Best-effort cleanup.
    }
  }

  return response
}

function getSessionBuyerUserId(request: NextRequest): string | null {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (!session.userId || !session.roles.includes('buyer')) {
    return null
  }

  return session.userId
}

function isSameOriginRequest(request: NextRequest): boolean {
  return request.headers.get('origin') === new URL(request.url).origin
}

async function readRevokeInput(request: NextRequest): Promise<RevokeInputResult> {
  const body: unknown = await request.json().catch(() => null)

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return Object.freeze({ ok: false, error: 'invalid_json' })
  }

  const keyId = (body as { keyId?: unknown }).keyId

  if (typeof keyId !== 'string' || !UUID_PATTERN.test(keyId)) {
    return Object.freeze({ ok: false, error: 'invalid_key_id' })
  }

  return Object.freeze({ ok: true, keyId })
}

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(Object.freeze({ success: false, data: null, error }), { status, headers: PRIVATE_NO_STORE_HEADERS })
}
