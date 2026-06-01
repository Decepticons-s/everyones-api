import { createHash, randomUUID } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { createAdminManualInMemorySlidingWindowRateLimiter } from '@/modules/admin/admin-manual-in-memory-sliding-window-rate-limiter'

import { loadConfig } from '@/config/env'
import { createBillingRepository } from '@/modules/billing/billing-repository'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { resolveSupplierConnectorFactory } from '@/modules/connector/supplier-connector-runtime'
import { createDatabasePool, withDatabaseClient, type DatabaseClient } from '@/modules/database/postgres'
import { createGatewayBuyerKeyDbAuthService } from '@/modules/gateway/gateway-buyer-key-db-auth-service'
import { createGatewayChatCompletionsService, type GatewayChatCompletionsServiceResult } from '@/modules/gateway/gateway-chat-completions-service'
import { normalizeGatewayChatCompletionsRequest } from '@/modules/gateway/gateway-chat-completions-request-contract'
import {
  createOpenAiChatCompletionResponse,
  createOpenAiChatCompletionSseEvents,
  MAX_OPENAI_ASSISTANT_CONTENT_LENGTH,
  type GatewayResponseUsageFrame,
} from '@/modules/gateway/gateway-openai-chat-completion-formatter'
import { createSupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { resolveDefaultSupplierRoute } from '@/modules/suppliers/default-supplier-route-resolver'
import { createSupplierStreamingService } from '@/modules/suppliers/supplier-streaming-service'
import { createStructuredLog } from '@/modules/observability/logger'

type ApiFailure = Readonly<{ success: false; data: null; error: 'unauthorized' | 'invalid_request' | 'upstream_unavailable' | 'rate_limited' | 'insufficient_balance' }>

type BuyerAuthSuccess = Readonly<{
  ok: true
  model: string
  buyerApiKeyId: string
  buyerUserId: string
  selectedTier: string
}>

type SupplierRouteResolutionInput = Readonly<{
  tier: string
  model: string
  rawBody: Record<string, unknown>
  buyerApiKeyId: string
  buyerUserId: string
}>

type SupplierRouteResolutionResult = Readonly<{
  supplierUserId: string
  supplierAccountId: string
  authId: string
}>

type SupplierRouteShape = Readonly<{
  supplierUserId: unknown
  supplierAccountId: unknown
  authId: unknown
}>

type SupplierRouteResolver = (input: SupplierRouteResolutionInput) => Promise<unknown>

type GatewayHandlerInput = Readonly<{
  rawBody: Record<string, unknown>
  buyerApiKeyId: string
  buyerUserId: string
  selectedTier: string
  supplierUserId: string
  supplierAccountId: string
  authId: string
  executionSessionId: string
}>

type GatewayResponseDeltaFrame = Readonly<{
  type: 'delta'
  delta: string
}>

type GatewayResponseDoneFrame = Readonly<{
  type: 'done'
}>

type GatewayResponseToolCallDeltaFrame = Readonly<{
  type: 'tool_call_delta'
  toolCallDelta: Readonly<{
    index: number
    id?: string
    type?: 'function'
    function?: Readonly<{
      name?: string
      arguments?: string
    }>
  }>
}>

type GatewayResponseFrame = GatewayResponseDeltaFrame | GatewayResponseUsageFrame | GatewayResponseToolCallDeltaFrame | GatewayResponseDoneFrame

type GatewayHandlerResult = Readonly<
  | { success: true; data: null }
  | { success: true; data: Readonly<{ frames: readonly GatewayResponseFrame[] }> }
>

type GatewayHandler = (input: GatewayHandlerInput) => Promise<GatewayHandlerResult>

const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'
const CHAT_COMPLETIONS_ROUTE_LIMIT_WINDOW_MS = 60_000
const CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW = 20
const CHAT_COMPLETIONS_ROUTE_LIMIT_STALE_KEY_TTL_MS = 5 * CHAT_COMPLETIONS_ROUTE_LIMIT_WINDOW_MS
const CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_ENTRIES = 2_000
const CHAT_COMPLETIONS_ROUTE_UNAUTHENTICATED_KEY = 'route:unauthenticated'
const CHAT_COMPLETIONS_ROUTE_PRESENTED_BEARER_KEY_PREFIX = 'route:presented-bearer:'
const CHAT_COMPLETIONS_ROUTE_PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH = 4
const CHAT_COMPLETIONS_ROUTE_LIMIT_KEY_PREFIX = 'route:auth:'
const RATE_LIMITER_FAILURE_TELEMETRY_WINDOW_MS = 10_000
const RATE_LIMITER_FAILURE_TELEMETRY_MAX_EMISSIONS_PER_WINDOW = 1
const CHAT_COMPLETIONS_ROUTE_MAX_REQUEST_BODY_BYTES = 1_048_576
const CLAUDE_CODE_DEFAULT_ROUTABLE_MODEL = 'gpt-5.5'
const CLAUDE_CODE_CLAUDE_4_MODEL_PATTERN = /^claude-(?:opus|sonnet|haiku)-4(?:-[A-Za-z0-9]+)+$/

type RateLimiterFailurePhase = 'none' | 'unauthenticated' | 'presented_bearer' | 'authenticated'

const chatCompletionsRouteGlobalRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: CHAT_COMPLETIONS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: CHAT_COMPLETIONS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_ENTRIES,
})

const chatCompletionsRoutePresentedBearerRateLimiter = createAdminManualInMemorySlidingWindowRateLimiter({
  windowMs: CHAT_COMPLETIONS_ROUTE_LIMIT_WINDOW_MS,
  maxRequestsPerWindow: CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_REQUESTS_PER_WINDOW,
  staleKeyTtlMs: CHAT_COMPLETIONS_ROUTE_LIMIT_STALE_KEY_TTL_MS,
  maxEntries: CHAT_COMPLETIONS_ROUTE_LIMIT_MAX_ENTRIES,
})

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

  const match = /^Bearer +(\S+)$/i.exec(authorizationHeader)
  if (!match) {
    return null
  }

  const token = match[1]
  return token && token.trim().length > 0 ? token : null
}

const isSupportedJsonRequestContentType = (contentTypeHeader: string | null): boolean => {
  if (contentTypeHeader === null) {
    return false
  }

  const [mediaType] = contentTypeHeader.split(';', 1)
  return mediaType?.trim().toLowerCase() === 'application/json'
}

function isValidContentLengthHeader(contentLengthHeader: string | null): boolean {
  if (contentLengthHeader === null) {
    return true
  }

  if (!/^[0-9]+$/.test(contentLengthHeader)) {
    return false
  }

  const contentLength = Number.parseInt(contentLengthHeader, 10)
  if (!Number.isSafeInteger(contentLength)) {
    return false
  }

  return contentLength <= CHAT_COMPLETIONS_ROUTE_MAX_REQUEST_BODY_BYTES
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

function isAcceptHeaderCompatible(acceptHeader: string | null, shouldStream: boolean): boolean {
  if (acceptHeader === null) {
    return true
  }

  const mediaTypes = parseAcceptHeaderMediaTypes(acceptHeader)
  if (mediaTypes.includes('*/*')) {
    return true
  }

  if (!shouldStream) {
    return mediaTypes.includes('application/json') || mediaTypes.includes('application/*')
  }

  return mediaTypes.includes('text/event-stream') || mediaTypes.includes('application/json')
}

function createDefaultSupplierRouteResolver(client: DatabaseClient): SupplierRouteResolver {
  return async (input) => {
    return await resolveDefaultSupplierRoute(client, Object.freeze({ tier: input.tier, model: input.model }))
  }
}

function resolvePublicGatewayRoutableModel(requestedModel: string): string {
  if (CLAUDE_CODE_CLAUDE_4_MODEL_PATTERN.test(requestedModel)) {
    return CLAUDE_CODE_DEFAULT_ROUTABLE_MODEL
  }

  return requestedModel
}

function createParsedBodyWithRoutableModel(
  parsedBody: Record<string, unknown>,
  routableModel: string,
): Record<string, unknown> {
  if (parsedBody.model === routableModel) {
    return parsedBody
  }

  return Object.freeze({
    ...parsedBody,
    model: routableModel,
  })
}

const MAX_GATEWAY_FRAME_COUNT = 4_096

function isGatewayResponseDeltaFrame(value: unknown): value is GatewayResponseDeltaFrame {
  if (!isPlainObject(value)) {
    return false
  }

  return value.type === 'delta' && typeof value.delta === 'string'
}

function isGatewayResponseDoneFrame(value: unknown): value is GatewayResponseDoneFrame {
  if (!isPlainObject(value)) {
    return false
  }

  return value.type === 'done'
}

function isGatewayResponseToolCallDeltaFrame(value: unknown): value is GatewayResponseToolCallDeltaFrame {
  if (!isPlainObject(value) || value.type !== 'tool_call_delta' || !isPlainObject(value.toolCallDelta)) {
    return false
  }

  return typeof value.toolCallDelta.index === 'number' && Number.isInteger(value.toolCallDelta.index)
}

function isGatewayResponseUsageFrame(value: unknown): value is GatewayResponseUsageFrame {
  if (!isPlainObject(value)) {
    return false
  }

  return (
    value.type === 'usage' &&
    typeof value.promptTokens === 'number' &&
    typeof value.completionTokens === 'number'
  )
}

function toGatewayResponseFrame(value: unknown): GatewayResponseFrame | null {
  if (isGatewayResponseDeltaFrame(value)) {
    return value
  }

  if (isGatewayResponseUsageFrame(value)) {
    return value
  }

  if (isGatewayResponseDoneFrame(value)) {
    return value
  }

  if (isGatewayResponseToolCallDeltaFrame(value)) {
    return value
  }

  return null
}

async function collectGatewayFrames(result: GatewayChatCompletionsServiceResult): Promise<readonly GatewayResponseFrame[] | null> {
  if (!result.ok) {
    return null
  }

  const frames: GatewayResponseFrame[] = []
  let totalContentLength = 0

  for await (const frame of result.stream) {
    if (frames.length >= MAX_GATEWAY_FRAME_COUNT) {
      return null
    }

    if (isPlainObject(frame) && frame.type === 'error') {
      return null
    }

    const safeFrame = toGatewayResponseFrame(frame)
    if (safeFrame === null) {
      return null
    }

    if (safeFrame.type === 'delta') {
      totalContentLength += safeFrame.delta.length
      if (totalContentLength > MAX_OPENAI_ASSISTANT_CONTENT_LENGTH) {
        return null
      }
    }

    frames.push(safeFrame)
  }

  return Object.freeze(frames)
}

function createDefaultGatewayHandler(client: DatabaseClient, config: ReturnType<typeof loadConfig>): GatewayHandler {
  return async (input: GatewayHandlerInput): Promise<GatewayHandlerResult> => {
    const repository = createSupplierRepository(client)
    const supplierAccount = await repository.findSupplierAccountById(input.supplierAccountId)

    if (!supplierAccount || supplierAccount.supplierUserId !== input.supplierUserId || supplierAccount.authId !== input.authId) {
      throw new Error('upstream_unavailable')
    }

    const createConnector = resolveSupplierConnectorFactory(
      Object.freeze({
        config,
        connectorType: supplierAccount.connectorType,
      }),
    )
    const connector = createConnector()
    const streamingService = createSupplierStreamingService({ repository, connector })
    const billingRepository = createBillingRepository(client)
    const lifecycleService = createSupplierGatewayLifecycleService({
      repository,
      streamingService,
      onBillingRequired: async (billingInput) => {
        await billingRepository.chargeForRequest(
          Object.freeze({
            buyerUserId: input.buyerUserId,
            tier: billingInput.selectedTier,
            model: billingInput.model,
            inputTokens: billingInput.inputTokens,
            outputTokens: billingInput.outputTokens,
            gatewayRequestId: billingInput.gatewayRequestId,
          }),
        )
      },
      onSupplierPayoutRequired: async (billingInput) => {
        await billingRepository.creditSupplierShareForUsage(
          Object.freeze({
            supplierUserId: billingInput.supplierUserId,
            tier: billingInput.selectedTier,
            model: billingInput.model,
            inputTokens: billingInput.inputTokens,
            outputTokens: billingInput.outputTokens,
            gatewayRequestId: billingInput.gatewayRequestId,
          }),
        )
      },
    })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const serviceResult = gatewayService.handleInternalRequest(
      Object.freeze({
        rawBody: input.rawBody,
        supplierUserId: input.supplierUserId,
        supplierAccountId: input.supplierAccountId,
        authId: input.authId,
        executionSessionId: input.executionSessionId,
        buyerUserId: input.buyerUserId,
        buyerApiKeyId: input.buyerApiKeyId,
        selectedTier: input.selectedTier,
      }),
    )

    const frames = await collectGatewayFrames(serviceResult)
    if (frames === null) {
      throw new Error('upstream_unavailable')
    }

    return Object.freeze({ success: true, data: Object.freeze({ frames }) })
  }
}

let supplierRouteResolverForTests: SupplierRouteResolver | null = null
let gatewayHandlerForTests: GatewayHandler | null = null
let rateLimiterFailurePhaseForTests: RateLimiterFailurePhase = 'none'

type RateLimiterFailureTelemetryState = Readonly<{
  windowStartedAtMs: number
  emittedCount: number
}>

let rateLimiterFailureTelemetryStateByStage: Readonly<Record<Exclude<RateLimiterFailurePhase, 'none'>, RateLimiterFailureTelemetryState>> = Object.freeze({
  unauthenticated: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  presented_bearer: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  authenticated: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
})

function getActiveSupplierRouteResolver(): SupplierRouteResolver | null {
  return supplierRouteResolverForTests
}

function getActiveGatewayHandler(client: DatabaseClient, config: ReturnType<typeof loadConfig>): GatewayHandler {
  return gatewayHandlerForTests ?? createDefaultGatewayHandler(client, config)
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
    && typeof value.selectedTier === 'string'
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

function isValidOpaqueInternalId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  if (value.length === 0 || value.length > 512 || value.trim() !== value) {
    return false
  }

  return /^[\x21-\x7E]+$/.test(value)
}

function isSupplierRouteResolutionResult(value: unknown): value is SupplierRouteResolutionResult {
  if (!isPlainObject(value)) {
    return false
  }

  const candidate = value as SupplierRouteShape
  return isValidInternalId(candidate.supplierUserId) && isValidInternalId(candidate.supplierAccountId) && isValidOpaqueInternalId(candidate.authId)
}

function assertTestEnvironment(): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('v1 chat completions test hooks are only available when NODE_ENV=test')
  }
}

function createChatCompletionsRouteLimiterKeyFromPresentedKey(presentedKey: string): string {
  const keyDigest = createHash('sha256').update(presentedKey).digest('hex')
  return `${CHAT_COMPLETIONS_ROUTE_LIMIT_KEY_PREFIX}${keyDigest}`
}

function createChatCompletionsCoarsePresentedBearerLimiterKey(presentedKey: string): string {
  const keyDigest = createHash('sha256').update(presentedKey).digest('hex')
  const coarseBucketId = keyDigest.slice(0, CHAT_COMPLETIONS_ROUTE_PRESENTED_BEARER_HASH_BUCKET_HEX_WIDTH)
  return `${CHAT_COMPLETIONS_ROUTE_PRESENTED_BEARER_KEY_PREFIX}${coarseBucketId}`
}

type LimiterAllowResult = Readonly<{ ok: true; allowed: boolean }> | Readonly<{ ok: false }>

function mapRateLimiterFailurePhaseForTelemetry(
  failurePhase: Exclude<RateLimiterFailurePhase, 'none'>,
): 'rate_limit_unauthenticated' | 'rate_limit_presented_bearer' | 'rate_limit_authenticated' {
  if (failurePhase === 'unauthenticated') {
    return 'rate_limit_unauthenticated'
  }

  if (failurePhase === 'presented_bearer') {
    return 'rate_limit_presented_bearer'
  }

  return 'rate_limit_authenticated'
}

function shouldEmitRateLimiterFailureTelemetry(failurePhase: Exclude<RateLimiterFailurePhase, 'none'>): boolean {
  const nowMs = Date.now()
  const currentState = rateLimiterFailureTelemetryStateByStage[failurePhase]
  const elapsedMs = nowMs - currentState.windowStartedAtMs
  const isWindowExpired = elapsedMs >= RATE_LIMITER_FAILURE_TELEMETRY_WINDOW_MS

  if (isWindowExpired) {
    rateLimiterFailureTelemetryStateByStage = Object.freeze({
      ...rateLimiterFailureTelemetryStateByStage,
      [failurePhase]: Object.freeze({
        windowStartedAtMs: nowMs,
        emittedCount: 1,
      }),
    })

    return true
  }

  const nextEmittedCount = currentState.emittedCount + 1
  rateLimiterFailureTelemetryStateByStage = Object.freeze({
    ...rateLimiterFailureTelemetryStateByStage,
    [failurePhase]: Object.freeze({
      windowStartedAtMs: currentState.windowStartedAtMs,
      emittedCount: nextEmittedCount,
    }),
  })

  return currentState.emittedCount < RATE_LIMITER_FAILURE_TELEMETRY_MAX_EMISSIONS_PER_WINDOW
}

function writeBestEffortChatTelemetry({
  level,
  event,
  stage,
}: Readonly<
  | {
      level: 'warn'
      event: 'api_v1_chat_completions_rate_limiter_failed'
      stage: 'rate_limit_unauthenticated' | 'rate_limit_presented_bearer' | 'rate_limit_authenticated'
    }
  | {
      level: 'error'
      event: 'api_v1_chat_completions_unavailable'
      stage: 'request'
    }
  | {
      level: 'warn'
      event: 'api_v1_chat_completions_pool_cleanup_failed'
      stage: 'pool_end'
    }
>): void {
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

function writeRateLimiterFailureTelemetry(failurePhase: Exclude<RateLimiterFailurePhase, 'none'>): void {
  if (!shouldEmitRateLimiterFailureTelemetry(failurePhase)) {
    return
  }

  writeBestEffortChatTelemetry({
    level: 'warn',
    event: 'api_v1_chat_completions_rate_limiter_failed',
    stage: mapRateLimiterFailurePhaseForTelemetry(failurePhase),
  })
}

function shouldAllowWithLimiterGuard(
  limiter: Readonly<{ shouldAllowByKey: (key: string) => boolean }>,
  key: string,
  failurePhase: Exclude<RateLimiterFailurePhase, 'none'>,
): LimiterAllowResult {
  try {
    if (rateLimiterFailurePhaseForTests === failurePhase) {
      throw new Error('chat_completions_route_rate_limiter_dependency_failure_for_tests')
    }

    return Object.freeze({ ok: true, allowed: limiter.shouldAllowByKey(key) })
  } catch {
    writeRateLimiterFailureTelemetry(failurePhase)
    return Object.freeze({ ok: false })
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const presentedKey = parseBearerToken(request.headers.get('authorization'))

  if (presentedKey === null) {
    const globalUnauthenticatedLimitResult = shouldAllowWithLimiterGuard(
      chatCompletionsRouteGlobalRateLimiter,
      CHAT_COMPLETIONS_ROUTE_UNAUTHENTICATED_KEY,
      'unauthenticated',
    )

    if (!globalUnauthenticatedLimitResult.ok) {
      return createFailureResponse(429, 'rate_limited')
    }

    if (!globalUnauthenticatedLimitResult.allowed) {
      return createFailureResponse(429, 'rate_limited')
    }

    return createFailureResponse(401, 'unauthorized')
  }

  const coarsePresentedBearerLimiterKey = createChatCompletionsCoarsePresentedBearerLimiterKey(presentedKey)
  const presentedBearerLimitResult = shouldAllowWithLimiterGuard(
    chatCompletionsRoutePresentedBearerRateLimiter,
    coarsePresentedBearerLimiterKey,
    'presented_bearer',
  )

  if (!presentedBearerLimitResult.ok) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!presentedBearerLimitResult.allowed) {
    return createFailureResponse(429, 'rate_limited')
  }

  const limiterKey = createChatCompletionsRouteLimiterKeyFromPresentedKey(presentedKey)
  const authenticatedLimitResult = shouldAllowWithLimiterGuard(
    chatCompletionsRouteGlobalRateLimiter,
    limiterKey,
    'authenticated',
  )

  if (!authenticatedLimitResult.ok) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!authenticatedLimitResult.allowed) {
    return createFailureResponse(429, 'rate_limited')
  }

  if (!isSupportedJsonRequestContentType(request.headers.get('content-type'))) {
    return createFailureResponse(400, 'invalid_request')
  }

  if (!isValidContentLengthHeader(request.headers.get('content-length'))) {
    return createFailureResponse(400, 'invalid_request')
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

  if (!isAcceptHeaderCompatible(request.headers.get('accept'), normalizedRequest.value.stream)) {
    return createFailureResponse(400, 'invalid_request')
  }

  const routableModel = resolvePublicGatewayRoutableModel(normalizedRequest.value.model)
  const parsedBodyForRouting = createParsedBodyWithRoutableModel(parsedBody, routableModel)

  let pool: ReturnType<typeof createDatabasePool> | null = null
  let response: NextResponse

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    response = await withDatabaseClient(pool, async (client) => {
      const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
      const authService = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository })
      const authResult = await authService.authenticate({ presentedKey, model: routableModel })

      if (!isBuyerAuthSuccess(authResult)) {
        return createFailureResponse(401, 'unauthorized')
      }

      const billingRepository = createBillingRepository(client)
      const buyerBalance = await billingRepository.getBuyerBalanceUsdCents(authResult.buyerUserId)

      if (buyerBalance === null || buyerBalance <= 0) {
        return createFailureResponse(402, 'insufficient_balance')
      }

      const resolver = getActiveSupplierRouteResolver() ?? createDefaultSupplierRouteResolver(client)

      let supplierRoute: unknown
      try {
        supplierRoute = await resolver(
          Object.freeze({
            tier: authResult.selectedTier,
            model: authResult.model,
            rawBody: parsedBodyForRouting,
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

      const gatewayHandler = getActiveGatewayHandler(client, config)
      const executionSessionId = randomUUID()

      try {
        const gatewayResult = await gatewayHandler(
          Object.freeze({
            rawBody: parsedBodyForRouting,
            buyerApiKeyId: authResult.buyerApiKeyId,
            buyerUserId: authResult.buyerUserId,
            selectedTier: authResult.selectedTier,
            supplierUserId: supplierRoute.supplierUserId,
            supplierAccountId: supplierRoute.supplierAccountId,
            authId: supplierRoute.authId,
            executionSessionId,
          }),
        )

        if (gatewayResult.data === null || !Array.isArray(gatewayResult.data.frames)) {
          return createFailureResponse(503, 'upstream_unavailable')
        }

        const responseId = `chatcmpl_${randomUUID()}`
        const responseCreated = Math.floor(Date.now() / 1000)

        if (normalizedRequest.value.stream) {
          const sseEvents = createOpenAiChatCompletionSseEvents(
            Object.freeze({
              id: responseId,
              model: authResult.model,
              nowUnixSeconds: responseCreated,
              frames: gatewayResult.data.frames,
            }),
          )

          const encoder = new TextEncoder()
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              for (const event of sseEvents) {
                controller.enqueue(encoder.encode(event))
              }

              controller.close()
            },
          })

          return new NextResponse(stream, {
            status: 200,
            headers: Object.freeze({
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
            }),
          })
        }

        const openAiResponse = createOpenAiChatCompletionResponse(
          Object.freeze({
            id: responseId,
            model: authResult.model,
            nowUnixSeconds: responseCreated,
            frames: gatewayResult.data.frames,
          }),
        )

        return NextResponse.json(openAiResponse, { status: 200 })
      } catch {
        return createFailureResponse(503, 'upstream_unavailable')
      }
    })
  } catch {
    writeBestEffortChatTelemetry({
      level: 'error',
      event: 'api_v1_chat_completions_unavailable',
      stage: 'request',
    })
    response = createFailureResponse(503, 'upstream_unavailable')
  }

  if (pool !== null) {
    try {
      await pool.end()
    } catch {
      writeBestEffortChatTelemetry({
        level: 'warn',
        event: 'api_v1_chat_completions_pool_cleanup_failed',
        stage: 'pool_end',
      })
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

export function resetV1ChatCompletionsRouteRateLimiterForTests(): void {
  assertTestEnvironment()
  chatCompletionsRouteGlobalRateLimiter.reset()
  chatCompletionsRoutePresentedBearerRateLimiter.reset()
  rateLimiterFailurePhaseForTests = 'none'
  rateLimiterFailureTelemetryStateByStage = Object.freeze({
    unauthenticated: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
    presented_bearer: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
    authenticated: Object.freeze({ windowStartedAtMs: 0, emittedCount: 0 }),
  })
}

export function setV1ChatCompletionsRouteRateLimiterFailurePhaseForTests(phase: RateLimiterFailurePhase): void {
  assertTestEnvironment()
  rateLimiterFailurePhaseForTests = phase
}
