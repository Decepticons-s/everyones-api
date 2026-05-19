import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createBillingRepository } from '@/modules/billing/billing-repository'
import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository, type BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { readSessionCookie, getSessionSecret, SESSION_COOKIE_NAME } from '@/modules/auth/session'
import { verifyGatewayBuyerApiKey } from '@/modules/gateway/gateway-buyer-api-key-verifier'

type ApiFailure = Readonly<{ success: false; data: null; error: string }>
type ApiSuccess = Readonly<{ success: true; data: Readonly<{ balanceUsdCents: number; selectedTier: string }> }>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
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
  return value.startsWith('eak_') && value.length <= MAX_PRESENTED_KEY_LENGTH && PRESENTED_KEY_PATTERN.test(value)
}

async function verifyBearerBuyer(
  repository: BuyerApiKeyRepository,
  presentedKey: string,
): Promise<Readonly<{ buyerUserId: string; selectedTier: string }> | null> {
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

  if (!keyVerificationResult.ok) {
    return null
  }

  return Object.freeze({ buyerUserId: verificationRecord.buyerUserId, selectedTier: verificationRecord.selectedTier })
}

async function resolveBuyerWalletSubject(
  request: NextRequest,
  repository: BuyerApiKeyRepository,
): Promise<Readonly<{ buyerUserId: string; selectedTier: string }> | null> {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())

  if (session.userId && session.roles.includes('buyer')) {
    const activeKey = await repository.findActiveByBuyerUserId(session.userId)
    return Object.freeze({ buyerUserId: session.userId, selectedTier: activeKey?.selectedTier ?? 'plus' })
  }

  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (presentedKey === null || !isReasonablePresentedKey(presentedKey)) {
    return null
  }

  return await verifyBearerBuyer(repository, presentedKey)
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = readSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, getSessionSecret())
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if ((!session.userId || !session.roles.includes('buyer')) && (presentedKey === null || !isReasonablePresentedKey(presentedKey))) {
    return createFailureResponse(401, 'unauthorized')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const repository = createBuyerApiKeyRepository(client)
      const subject = await resolveBuyerWalletSubject(request, repository)

      if (!subject) {
        return createFailureResponse(401, 'unauthorized')
      }

      const billingRepository = createBillingRepository(client)
      const balanceUsdCents = await billingRepository.getBuyerBalanceUsdCents(subject.buyerUserId)

      return NextResponse.json(
        Object.freeze({
          success: true,
          data: Object.freeze({
            balanceUsdCents: balanceUsdCents ?? 0,
            selectedTier: subject.selectedTier,
          }),
        }) satisfies ApiSuccess,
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
