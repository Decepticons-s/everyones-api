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
  error: 'unauthorized' | 'invalid_request' | 'upstream_unavailable' | 'rate_limited'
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
const MODELS_ROUTE_TOKEN_PRESENT_KEY = 'token_present:global'
const MODELS_ROUTE_TOKEN_KEY_PREFIX = 'token:'
const RATE_LIMITER_FAILURE_TELEMETRY_WINDOW_MS = 10_000
const RATE_LIMITER_FAILURE_TELEMETRY_MAX_EMISSIONS_PER_WINDOW = 1
const modelsRouteRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: MODELS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: MODELS_ROUTE_LIMIT_MAX_ENTRIES,
})

const modelsRouteAnonymousRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: MODELS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: MODELS_ROUTE_LIMIT_MAX_ENTRIES,
})

const modelsRouteTokenPresentRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: MODELS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: MODELS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: MODELS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: MODELS_ROUTE_LIMIT_MAX_ENTRIES,
})

let apiV1ModelsSuccessObserverForTests: ApiV1ModelsSuccessObserverForTests | null = null

type LimiterFailureInjectionStage = 'anonymous' | 'token_present' | 'token'

type LimiterFailureTelemetryStage = 'rate_limit_anonymous' | 'rate_limit_token_present' | 'rate_limit_token'

type LimiterFailureTelemetryState = Readonly<{
  windowStartedAtMs: number
  emittedCount: number
}>

const MODELS_ROUTE_LIMITER_DEPENDENCY_FAILURE_FOR_TESTS = 'models_route_limiter_dependency_failure_for_tests'

let limiterFailureInjectionStageForTests: LimiterFailureInjectionStage | null = null
let limiterFailureInjectionMessageForTests: string | null = null
let limiterFailureTelemetryStateByStage: Readonly<Record<LimiterFailureTelemetryStage, LimiterFailureTelemetryState>> = Object.freeze({
  rate_limit_anonymous: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  rate_limit_token_present: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  rate_limit_token: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
})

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

function parseAcceptHeaderMediaTypes(acceptHeader: string): readonly string[] {
  return acceptHeader
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .flatMap((entry) => {
      const segments = entry.split(';').map((segment) => segment.trim()).filter((segment) => segment.length > 0)
      if (segments.length === 0) {
        return []
      }

      const mediaType = segments[0]?.toLowerCase()
      if (!mediaType) {
        return []
      }

      const qSegment = segments.find((segment) => /^q\s*=\s*/i.test(segment))
      if (!qSegment) {
        return [mediaType]
      }

      const qValueRaw = qSegment.split('=', 2)[1]?.trim()
      if (!qValueRaw) {
        return []
      }

      if (!/^(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?)$/.test(qValueRaw)) {
        return []
      }

      const qValue = Number(qValueRaw)
      if (!Number.isFinite(qValue) || qValue <= 0 || qValue > 1) {
        return []
      }

      return [mediaType]
    })
}

function isAcceptHeaderCompatible(acceptHeader: string | null): boolean {
  if (acceptHeader === null) {
    return true
  }

  const mediaTypes = parseAcceptHeaderMediaTypes(acceptHeader)
  return mediaTypes.includes('*/*') || mediaTypes.includes('application/json') || mediaTypes.includes('application/*')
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

const mapLimiterFailureStageForTelemetry = (
  stage: LimiterFailureInjectionStage,
): LimiterFailureTelemetryStage => {
  if (stage === 'anonymous') {
    return 'rate_limit_anonymous'
  }

  if (stage === 'token_present') {
    return 'rate_limit_token_present'
  }

  return 'rate_limit_token'
}

const shouldEmitLimiterFailureTelemetry = (telemetryStage: LimiterFailureTelemetryStage): boolean => {
  const nowMs = Date.now()
  const currentState = limiterFailureTelemetryStateByStage[telemetryStage]
  const elapsedMs = nowMs - currentState.windowStartedAtMs
  const isWindowExpired = elapsedMs >= RATE_LIMITER_FAILURE_TELEMETRY_WINDOW_MS

  if (isWindowExpired) {
    limiterFailureTelemetryStateByStage = Object.freeze({
      ...limiterFailureTelemetryStateByStage,
      [telemetryStage]: Object.freeze({
        windowStartedAtMs: nowMs,
        emittedCount: 1,
      }),
    })

    return true
  }

  const nextEmittedCount = currentState.emittedCount + 1
  limiterFailureTelemetryStateByStage = Object.freeze({
    ...limiterFailureTelemetryStateByStage,
    [telemetryStage]: Object.freeze({
      windowStartedAtMs: currentState.windowStartedAtMs,
      emittedCount: nextEmittedCount,
    }),
  })

  return currentState.emittedCount < RATE_LIMITER_FAILURE_TELEMETRY_MAX_EMISSIONS_PER_WINDOW
}

const writeBestEffortModelsTelemetry = ({
  level,
  event,
  stage,
}: Readonly<{
  level: 'warn' | 'error'
  event:
    | 'api_v1_models_rate_limiter_failed'
    | 'api_v1_models_auth_probe_failed'
    | 'api_v1_models_unavailable'
    | 'api_v1_models_pool_cleanup_failed'
  stage: 'rate_limit_anonymous' | 'rate_limit_token_present' | 'rate_limit_token' | 'auth_probe' | 'request' | 'pool_end'
}>): void => {
  try {
    const structuredLogLine = createStructuredLog({
      level,
      event,
      metadata: Object.freeze({ stage }),
    })

    try {
      process.stderr.write(`${structuredLogLine}\n`)
    } catch {
      // Best-effort telemetry only.
    }
  } catch {
    // Best-effort telemetry only.
  }
}

const writeLimiterFailureTelemetry = (telemetryStage: LimiterFailureTelemetryStage): void => {
  if (!shouldEmitLimiterFailureTelemetry(telemetryStage)) {
    return
  }

  writeBestEffortModelsTelemetry({
    level: 'warn',
    event: 'api_v1_models_rate_limiter_failed',
    stage: telemetryStage,
  })
}

const shouldAllowLimiterKey = (
  stage: LimiterFailureInjectionStage,
  shouldAllowByKey: (key: string) => boolean,
  key: string,
): boolean => {
  try {
    if (process.env.NODE_ENV === 'test' && limiterFailureInjectionStageForTests === stage) {
      throw new Error(
        limiterFailureInjectionMessageForTests ?? MODELS_ROUTE_LIMITER_DEPENDENCY_FAILURE_FOR_TESTS,
      )
    }

    return shouldAllowByKey(key)
  } catch {
    writeLimiterFailureTelemetry(mapLimiterFailureStageForTelemetry(stage))
    return false
  }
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
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (presentedKey === null) {
    if (
      !shouldAllowLimiterKey(
        'anonymous',
        modelsRouteAnonymousRateLimiter.shouldAllowByKey.bind(modelsRouteAnonymousRateLimiter),
        getAnonymousRateLimitKey(),
      )
    ) {
      return createFailureResponse(429, 'rate_limited')
    }

    return createFailureResponse(401, 'unauthorized')
  }

  if (
    !shouldAllowLimiterKey(
      'token_present',
      modelsRouteTokenPresentRateLimiter.shouldAllowByKey.bind(modelsRouteTokenPresentRateLimiter),
      MODELS_ROUTE_TOKEN_PRESENT_KEY,
    )
  ) {
    return createFailureResponse(429, 'rate_limited')
  }

  const rateLimitKey = getRateLimitKey(presentedKey)

  if (!shouldAllowLimiterKey('token', modelsRouteRateLimiter.shouldAllowByKey.bind(modelsRouteRateLimiter), rateLimitKey)) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!isAcceptHeaderCompatible(request.headers.get('accept'))) {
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
      const allowedModels = getGatewayChatCompletionsAllowedModels()
      const authResults = await Promise.all(
        allowedModels.map(async (candidateModel) => {
          try {
            return {
              candidateModel,
              authResult: await authService.authenticate({ presentedKey, model: candidateModel }),
            }
          } catch {
            writeBestEffortModelsTelemetry({
              level: 'warn',
              event: 'api_v1_models_auth_probe_failed',
              stage: 'auth_probe',
            })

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
    writeBestEffortModelsTelemetry({
      level: 'error',
      event: 'api_v1_models_unavailable',
      stage: 'request',
    })
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      writeBestEffortModelsTelemetry({
        level: 'warn',
        event: 'api_v1_models_pool_cleanup_failed',
        stage: 'pool_end',
      })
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

export function setApiV1ModelsLimiterFailureInjectionStageForTests(
  stage: LimiterFailureInjectionStage | null,
): void {
  if (process.env.NODE_ENV !== 'test') {
    return
  }

  limiterFailureInjectionStageForTests = stage
}

export function setApiV1ModelsLimiterFailureInjectionMessageForTests(message: string | null): void {
  if (process.env.NODE_ENV !== 'test') {
    return
  }

  limiterFailureInjectionMessageForTests = message
}

export function resetApiV1ModelsRouteRateLimiterForTests(): void {
  if (process.env.NODE_ENV !== 'test') {
    return
  }

  modelsRouteRateLimiter.reset()
  modelsRouteAnonymousRateLimiter.reset()
  modelsRouteTokenPresentRateLimiter.reset()
  limiterFailureInjectionStageForTests = null
  limiterFailureInjectionMessageForTests = null
  limiterFailureTelemetryStateByStage = Object.freeze({
    rate_limit_anonymous: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
    rate_limit_token_present: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
    rate_limit_token: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  })
  apiV1ModelsSuccessObserverForTests = null
}
