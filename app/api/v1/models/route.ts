import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createGatewayBuyerKeyDbAuthService } from '@/modules/gateway/gateway-buyer-key-db-auth-service'
import {
  getGatewayChatCompletionsAllowedModels,
  isGatewayChatCompletionsModelAllowed,
} from '@/modules/gateway/gateway-chat-completions-model-allowlist'
import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'
import { createStructuredLog } from '@/modules/observability/logger'

type ApiFailure = Readonly<{
  success: false
  data: null
  error: 'unauthorized' | 'upstream_unavailable' | 'rate_limited'
}>

type OpenAiModel = Readonly<{
  id: string
  object: 'model'
  created: number
  owned_by: string
}>

type OpenAiModelsListResponse = Readonly<{
  object: 'list'
  data: readonly OpenAiModel[]
}>

export type ApiV1ModelsSuccessObserverForTests = (models: readonly string[]) => void | Promise<void>

const MODEL_OWNER = 'everyones-api'
const MODELS_ROUTE_LIMIT_WINDOW_MS = 60_000
const MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW = 20
const MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS = 5 * MODELS_ROUTE_LIMIT_WINDOW_MS
const MODELS_ROUTE_LIMIT_MAX_ENTRIES = 2_000
const MODELS_ROUTE_ANONYMOUS_KEY = 'anon:global'
const MODELS_ROUTE_TOKEN_KEY_PREFIX = 'token:'
const MODELS_ROUTE_GLOBAL_KEY = 'route:global'

const modelsRouteRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: MODELS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: MODELS_ROUTE_LIMIT_MAX_ENTRIES,
})

const modelsRouteGlobalRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: MODELS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: MODELS_ROUTE_LIMIT_MAX_ENTRIES,
})

let apiV1ModelsSuccessObserverForTests: ApiV1ModelsSuccessObserverForTests | null = null

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'

const createFailureResponse = (status: number, error: ApiFailure['error']): NextResponse<ApiFailure> => {
  return NextResponse.json(
    Object.freeze({
      success: false,
      data: null,
      error,
    }),
    status === 401
      ? {
          status,
          headers: Object.freeze({
            'www-authenticate': BEARER_AUTH_CHALLENGE,
          }),
        }
      : { status },
  )
}

const parseBearerToken = (authorizationHeader: string | null): string | null => {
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

const hashTokenForRateLimitKey = (token: string): string => {
  return createHash('sha256').update(token).digest('hex')
}

const getAnonymousRateLimitKey = (): string => {
  return MODELS_ROUTE_ANONYMOUS_KEY
}

const getRateLimitKey = (presentedKey: string | null): string => {
  if (presentedKey !== null) {
    return `${MODELS_ROUTE_TOKEN_KEY_PREFIX}${hashTokenForRateLimitKey(presentedKey)}`
  }

  return getAnonymousRateLimitKey()
}

function createOpenAiModelsListResponse(models: readonly string[]): OpenAiModelsListResponse {
  return Object.freeze({
    object: 'list',
    data: Object.freeze(
      models.map((id) =>
        Object.freeze({
          id,
          object: 'model' as const,
          created: 0,
          owned_by: MODEL_OWNER,
        }),
      ),
    ),
  })
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!modelsRouteGlobalRateLimiter.shouldAllowByKey(MODELS_ROUTE_GLOBAL_KEY)) {
    return createFailureResponse(429, 'rate_limited')
  }

  const presentedKey = parseBearerToken(request.headers.get('authorization'))
  const rateLimitKey = getRateLimitKey(presentedKey)

  if (!modelsRouteRateLimiter.shouldAllowByKey(rateLimitKey)) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (presentedKey === null) {
    return createFailureResponse(401, 'unauthorized')
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
      const authService = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository })
      const allowedModels = getGatewayChatCompletionsAllowedModels()
      const authResults = await Promise.all(
        allowedModels.map(async (candidateModel) => {
          try {
            return {
              candidateModel,
              authResult: await authService.authenticate({ presentedKey, model: candidateModel }),
            }
          } catch {
            process.stderr.write(
              `${createStructuredLog({
                level: 'warn',
                event: 'api_v1_models_auth_probe_failed',
                metadata: Object.freeze({ stage: 'auth_probe' }),
              })}\n`,
            )

            return {
              candidateModel,
              authResult: Object.freeze({ ok: false as const, errorCode: 'gateway_buyer_key_auth_rejected' as const }),
            }
          }
        }),
      )

      const authenticatedModels = authResults.reduce<Set<string>>((accumulator, { authResult }) => {
        if (!authResult.ok) {
          return accumulator
        }

        const normalizedModel = authResult.model
        if (!isGatewayChatCompletionsModelAllowed(normalizedModel)) {
          return accumulator
        }

        return new Set([...accumulator, normalizedModel])
      }, new Set<string>())

      if (authenticatedModels.size === 0) {
        return createFailureResponse(401, 'unauthorized')
      }

      const authenticatedModelList = Object.freeze(Array.from(authenticatedModels))

      if (apiV1ModelsSuccessObserverForTests !== null) {
        await apiV1ModelsSuccessObserverForTests(authenticatedModelList)
      }

      return NextResponse.json(createOpenAiModelsListResponse(authenticatedModelList), { status: 200 })
    })
  } catch {
    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_v1_models_unavailable',
        metadata: Object.freeze({ stage: 'request' }),
      })}\n`,
    )
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      process.stderr.write(
        `${createStructuredLog({
          level: 'warn',
          event: 'api_v1_models_pool_cleanup_failed',
          metadata: Object.freeze({ stage: 'pool_end' }),
        })}\n`,
      )
    }
  }

  return response
}

export function setApiV1ModelsSuccessObserverForTests(observer: ApiV1ModelsSuccessObserverForTests): void {
  if (process.env.NODE_ENV !== 'test') {
    return
  }

  apiV1ModelsSuccessObserverForTests = observer
}

export function resetApiV1ModelsRouteRateLimiterForTests(): void {
  if (process.env.NODE_ENV !== 'test') {
    return
  }

  modelsRouteRateLimiter.reset()
  modelsRouteGlobalRateLimiter.reset()
  apiV1ModelsSuccessObserverForTests = null
}
