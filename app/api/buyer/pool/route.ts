import { NextResponse, type NextRequest } from 'next/server'

import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { loadConfig } from '@/config/env'
import { verifyGatewayBuyerApiKey } from '@/modules/gateway/gateway-buyer-api-key-verifier'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: Readonly<{ selectedTier: string }> }>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
const VALID_TIERS = new Set(['plus', 'pro', 'max'])
const MAX_PRESENTED_KEY_LENGTH = 256
const PRESENTED_KEY_PATTERN = /^eak_[A-Za-z0-9_-]+$/

function createFailureResponse(status: number, error: string): NextResponse<ApiFailure> {
  return NextResponse.json(
    Object.freeze({ success: false, data: null, error }),
    status === 401
      ? { status, headers: Object.freeze({ 'www-authenticate': BEARER_AUTH_CHALLENGE }) }
      : { status },
  )
}

function parseBearerToken(authorizationHeader: string | null): string | null {
  if (authorizationHeader === null) {
    return null
  }

  const match = /^Bearer +(\S+)$/i.exec(authorizationHeader)
  if (!match) {
    return null
  }

  const token = match[1]
  return token && token.trim().length > 0 ? token : null
}

function isReasonablePresentedKey(value: string): boolean {
  if (!value.startsWith('eak_')) {
    return false
  }

  if (value.length > MAX_PRESENTED_KEY_LENGTH) {
    return false
  }

  return PRESENTED_KEY_PATTERN.test(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

async function resolveBearerBuyerApiKeyId(repository: BuyerApiKeyRepository, presentedKey: string): Promise<string | null> {
  let keyPrefix: string
  try {
    keyPrefix = createBuyerApiKeyDisplayPrefix(presentedKey)
  } catch {
    return null
  }

  const verificationRecord = await repository.findActiveForVerificationByPrefix(keyPrefix)

  if (!verificationRecord) {
    return null
  }

  const keyVerificationResult = await verifyGatewayBuyerApiKey({
    presentedKey,
    storedHash: verificationRecord.keyHash,
  })

  return keyVerificationResult.ok ? verificationRecord.id : null
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const presentedKey = parseBearerToken(request.headers.get('authorization'))
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())
  const sessionBuyerUserId = session.userId && session.roles.includes('buyer') ? session.userId : null

  if (sessionBuyerUserId === null && (presentedKey === null || !isReasonablePresentedKey(presentedKey))) {
    return createFailureResponse(401, 'unauthorized')
  }

  let parsedBody: unknown

  try {
    parsedBody = await request.json()
  } catch {
    return createFailureResponse(400, 'invalid_request')
  }

  if (!isPlainObject(parsedBody)) {
    return createFailureResponse(400, 'invalid_request')
  }

  const tier = parsedBody['tier']

  if (typeof tier !== 'string' || !VALID_TIERS.has(tier)) {
    return createFailureResponse(400, 'invalid_tier')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const repository = createBuyerApiKeyRepository(client)
      const activeBuyerApiKey = sessionBuyerUserId === null
        ? await resolveBearerBuyerApiKeyId(repository, presentedKey ?? '')
        : await repository.findActiveByBuyerUserId(sessionBuyerUserId)
      const buyerApiKeyId = typeof activeBuyerApiKey === 'string' ? activeBuyerApiKey : activeBuyerApiKey?.id

      if (!buyerApiKeyId) {
        return createFailureResponse(401, 'unauthorized')
      }

      await repository.updateSelectedTier(buyerApiKeyId, tier)

      return NextResponse.json(
        Object.freeze({ success: true, data: Object.freeze({ selectedTier: tier }) }) satisfies ApiSuccess,
        { status: 200 },
      )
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
