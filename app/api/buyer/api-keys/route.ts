import { randomUUID } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { getSessionSecret, readSessionCookie, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRecord } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

import { shouldAllowBuyerApiKeyManagementRequest } from './route-rate-limit'
import { isSameOriginRequest } from './same-origin'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ListSuccess = Readonly<{ success: true; data: Readonly<{ keys: readonly BuyerApiKeyRecord[] }> }>
type CreateSuccess = Readonly<{ success: true; data: Readonly<{ key: BuyerApiKeyRecord; plaintextKey: string }> }>
type DeleteSuccess = Readonly<{ success: true; data: Readonly<{ deleted: true }> }>
type CreateInputResult = Readonly<{ ok: true; name: string | null }> | Readonly<{ ok: false; error: 'invalid_json' | 'invalid_key_name' }>
type DeleteInputResult = Readonly<{ ok: true; keyId: string }> | Readonly<{ ok: false; error: 'invalid_json' | 'invalid_key_id' }>

const MAX_KEY_NAME_LENGTH = 80
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVATE_NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'private, no-store', vary: 'Cookie' })

export async function GET(request: NextRequest): Promise<NextResponse> {
  const buyerUserId = getSessionBuyerUserId(request)

  if (!buyerUserId) {
    return createFailureResponse(401, 'unauthorized')
  }

  let config: ReturnType<typeof loadConfig>

  try {
    config = loadConfig()
  } catch {
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!(await shouldAllowBuyerApiKeyManagementRequest(config, buyerUserId, 'read'))) {
    return createFailureResponse(429, 'rate_limited')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    pool = createDatabasePool(config.databaseUrl)
    response = await withDatabaseClient(pool, async (client) => {
      const repository = createBuyerApiKeyRepository(client)
      const keys = await repository.listByBuyerUserId(buyerUserId)
      return NextResponse.json(Object.freeze({ success: true, data: Object.freeze({ keys }) }) satisfies ListSuccess, {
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

export async function POST(request: NextRequest): Promise<NextResponse> {
  const buyerUserId = getSessionBuyerUserId(request)

  if (!buyerUserId) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (!isSameOriginRequest(request)) {
    return createFailureResponse(403, 'origin_not_allowed')
  }

  const input = await readCreateInput(request)

  if (!input.ok) {
    return createFailureResponse(input.error === 'invalid_json' ? 400 : 400, input.error)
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
      const keyMaterial = await createBuyerApiKeyMaterial()
      const repository = createBuyerApiKeyRepository(client)
      const key = await repository.createBuyerApiKey(Object.freeze({
        id: randomUUID(),
        buyerUserId,
        keyPrefix: keyMaterial.prefix,
        keyHash: keyMaterial.hash,
        status: 'active',
        name: input.name,
      }))

      return NextResponse.json(Object.freeze({
        success: true,
        data: Object.freeze({ key, plaintextKey: keyMaterial.plaintextKey }),
      }) satisfies CreateSuccess, { status: 201, headers: PRIVATE_NO_STORE_HEADERS })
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

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const buyerUserId = getSessionBuyerUserId(request)

  if (!buyerUserId) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (!isSameOriginRequest(request)) {
    return createFailureResponse(403, 'origin_not_allowed')
  }

  const input = await readDeleteInput(request)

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
      const deleted = await repository.deleteForBuyer(Object.freeze({ buyerUserId, keyId: input.keyId }))

      if (!deleted) {
        return createFailureResponse(404, 'key_not_found')
      }

      return NextResponse.json(Object.freeze({ success: true, data: Object.freeze({ deleted: true }) }) satisfies DeleteSuccess, {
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

async function readCreateInput(request: NextRequest): Promise<CreateInputResult> {
  const body: unknown = await request.json().catch(() => null)

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return Object.freeze({ ok: false, error: 'invalid_json' })
  }

  const name = (body as { name?: unknown }).name

  if (name === undefined || name === null) {
    return Object.freeze({ ok: true, name: null })
  }

  if (typeof name !== 'string') {
    return Object.freeze({ ok: false, error: 'invalid_key_name' })
  }

  const trimmedName = name.trim()

  if (trimmedName.length > MAX_KEY_NAME_LENGTH) {
    return Object.freeze({ ok: false, error: 'invalid_key_name' })
  }

  return Object.freeze({ ok: true, name: trimmedName.length > 0 ? trimmedName : null })
}

async function readDeleteInput(request: NextRequest): Promise<DeleteInputResult> {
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
