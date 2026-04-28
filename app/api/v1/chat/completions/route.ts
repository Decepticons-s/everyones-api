import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createGatewayBuyerKeyDbAuthService } from '@/modules/gateway/gateway-buyer-key-db-auth-service'
import { normalizeGatewayChatCompletionsRequest } from '@/modules/gateway/gateway-chat-completions-request-contract'

type ApiFailure = Readonly<{ success: false; data: null; error: 'unauthorized' | 'invalid_request' | 'upstream_unavailable' }>

type BuyerAuthSuccess = Readonly<{
  ok: true
  model: string
  buyerApiKeyId: string
  buyerUserId: string
}>

type SupplierRouteResolutionInput = Readonly<{
  model: string
  rawBody: Record<string, unknown>
  buyerApiKeyId: string
  buyerUserId: string
}>

type SupplierRouteResolutionResult = Readonly<{
  supplierUserId: string
  supplierAccountId: string
}>

type SupplierRouteShape = Readonly<{
  supplierUserId: unknown
  supplierAccountId: unknown
}>

type SupplierRouteResolver = (input: SupplierRouteResolutionInput) => Promise<unknown>

type GatewayHandlerInput = Readonly<{
  rawBody: Record<string, unknown>
  presentedKey: string
  buyerApiKeyId: string
  buyerUserId: string
  supplierUserId: string
  supplierAccountId: string
}>

type GatewayHandler = (input: GatewayHandlerInput) => Promise<unknown>

const createFailureResponse = (status: number, error: ApiFailure['error']): NextResponse<ApiFailure> => {
  return NextResponse.json(
    Object.freeze({
      success: false,
      data: null,
      error,
    }),
    { status },
  )
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const parseBearerToken = (authorizationHeader: string | null): string | null => {
  if (authorizationHeader === null) {
    return null
  }

  const match = /^Bearer (\S+)$/.exec(authorizationHeader)
  if (!match) {
    return null
  }

  const token = match[1]
  return token && token.trim().length > 0 ? token : null
}

const defaultSupplierRouteResolver: SupplierRouteResolver = async () => {
  return null
}

const defaultGatewayHandler: GatewayHandler = async () => {
  return Object.freeze({ success: false, data: null, error: 'upstream_unavailable' })
}

let supplierRouteResolverForTests: SupplierRouteResolver | null = null
let gatewayHandlerForTests: GatewayHandler | null = null

function getActiveSupplierRouteResolver(): SupplierRouteResolver {
  return supplierRouteResolverForTests ?? defaultSupplierRouteResolver
}

function getActiveGatewayHandler(): GatewayHandler {
  return gatewayHandlerForTests ?? defaultGatewayHandler
}

function isBuyerAuthSuccess(value: unknown): value is BuyerAuthSuccess {
  if (!isPlainObject(value)) {
    return false
  }

  return (
    value.ok === true
    && typeof value.model === 'string'
    && typeof value.buyerApiKeyId === 'string'
    && typeof value.buyerUserId === 'string'
  )
}

function isValidInternalId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  if (value.length === 0 || value.trim() !== value) {
    return false
  }

  return /^[A-Za-z0-9_-]{1,128}$/.test(value)
}

function isSupplierRouteResolutionResult(value: unknown): value is SupplierRouteResolutionResult {
  if (!isPlainObject(value)) {
    return false
  }

  const candidate = value as SupplierRouteShape
  return isValidInternalId(candidate.supplierUserId) && isValidInternalId(candidate.supplierAccountId)
}

function assertTestEnvironment(): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('v1 chat completions test hooks are only available when NODE_ENV=test')
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (presentedKey === null) {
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

  const normalizedRequest = normalizeGatewayChatCompletionsRequest(parsedBody)

  if (!normalizedRequest.ok) {
    return createFailureResponse(400, 'invalid_request')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
      const authService = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository })
      const authResult = await authService.authenticate({ presentedKey, model: normalizedRequest.value.model })

      if (!isBuyerAuthSuccess(authResult)) {
        return createFailureResponse(401, 'unauthorized')
      }

      const resolver = getActiveSupplierRouteResolver()

      let supplierRoute: unknown
      try {
        supplierRoute = await resolver(
          Object.freeze({
            model: authResult.model,
            rawBody: parsedBody,
            buyerApiKeyId: authResult.buyerApiKeyId,
            buyerUserId: authResult.buyerUserId,
          }),
        )
      } catch {
        return createFailureResponse(503, 'upstream_unavailable')
      }

      if (!isSupplierRouteResolutionResult(supplierRoute)) {
        return createFailureResponse(503, 'upstream_unavailable')
      }

      const gatewayHandler = getActiveGatewayHandler()

      try {
        await gatewayHandler(
          Object.freeze({
            rawBody: parsedBody,
            presentedKey,
            buyerApiKeyId: authResult.buyerApiKeyId,
            buyerUserId: authResult.buyerUserId,
            supplierUserId: supplierRoute.supplierUserId,
            supplierAccountId: supplierRoute.supplierAccountId,
          }),
        )

        return NextResponse.json(
          Object.freeze({
            success: true,
            data: null,
            error: null,
          }),
          { status: 200 },
        )
      } catch {
        return createFailureResponse(503, 'upstream_unavailable')
      }
    })
  } catch {
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      return createFailureResponse(503, 'upstream_unavailable')
    }
  }

  return response
}

export function setV1ChatCompletionsSupplierRouteResolverForTests(resolver: SupplierRouteResolver): void {
  assertTestEnvironment()
  supplierRouteResolverForTests = resolver
}

export function setV1ChatCompletionsGatewayHandlerForTests(handler: GatewayHandler): void {
  assertTestEnvironment()
  gatewayHandlerForTests = handler
}

export function resetV1ChatCompletionsRouteStateForTests(): void {
  assertTestEnvironment()
  supplierRouteResolverForTests = null
  gatewayHandlerForTests = null
}
