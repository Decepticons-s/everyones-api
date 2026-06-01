import {
  GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES,
  normalizeGatewayChatCompletionsRequest,
  type GatewayChatCompletionsParseErrorCode,
  type GatewayChatCompletionsToolConfig,
} from '@/modules/gateway/gateway-chat-completions-request-contract'
import {
  composeGatewayInternalAuth,
  type ComposeGatewayInternalAuthResult,
} from '@/modules/gateway/gateway-internal-auth-composer'
import { mapGatewayStreamEvent, type InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import type { SupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'

export type HandleGatewayInternalRequestInput = Readonly<{
  rawBody: unknown
  supplierUserId: string
  supplierAccountId: string
  authId: string
  executionSessionId: string
  buyerUserId?: string
  buyerApiKeyId?: string
  selectedTier?: string
}>

export type HandleGatewayInternalAuthenticatedRequestInput = HandleGatewayInternalRequestInput &
  Readonly<{
    presentedKey: unknown
    storedHash: unknown
    buyerApiKeyStatus: unknown
  }>

const GATEWAY_INTERNAL_ONLY_REJECTION_CODES = [
  'gateway_internal_invalid_supplier_user_id',
  'gateway_internal_invalid_supplier_account_id',
  'gateway_internal_auth_rejected',
  'gateway_upstream_failed',
] as const

export const GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES = Object.freeze([
  ...GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES,
  ...GATEWAY_INTERNAL_ONLY_REJECTION_CODES,
] as const)

export type GatewayInternalChatCompletionsRejectionCode =
  | GatewayChatCompletionsParseErrorCode
  | (typeof GATEWAY_INTERNAL_ONLY_REJECTION_CODES)[number]

export type GatewayChatCompletionsServiceResult =
  | Readonly<{ ok: false; errorCode: GatewayInternalChatCompletionsRejectionCode }>
  | Readonly<{ ok: true; stream: AsyncIterable<InternalGatewayStreamFrame> }>

export type GatewayChatCompletionsService = Readonly<{
  handleInternalRequest: (input: HandleGatewayInternalRequestInput) => GatewayChatCompletionsServiceResult
  handleInternalAuthenticatedRequest: (
    input: HandleGatewayInternalAuthenticatedRequestInput,
  ) => Promise<GatewayChatCompletionsServiceResult>
}>

type ExecuteInternalStreamingRequestInput = Parameters<
  SupplierGatewayLifecycleService['executeInternalStreamingRequest']
>[0]

type GatewayLifecycleLikeService = Readonly<{
  executeInternalStreamingRequest: (
    input: ExecuteInternalStreamingRequestInput,
  ) => AsyncIterable<unknown>
}>

type GatewayLifecycleDiagnostic =
  | Readonly<{
      code: 'gateway_lifecycle_invocation_failed'
      supplierUserId: string
      supplierAccountId: string
    }>
  | Readonly<{
      code: 'gateway_lifecycle_stream_iteration_failed'
    }>
  | Readonly<{
      code: 'gateway_lifecycle_stream_event_limit_exceeded'
    }>
  | Readonly<{
      code: 'gateway_internal_auth_invocation_failed'
    }>

type GatewayChatCompletionsServiceDependencies = Readonly<{
  lifecycleService: GatewayLifecycleLikeService
  authenticateInternalRequest?: (input: {
    presentedKey: unknown
    storedHash: unknown
    buyerApiKeyStatus: unknown
    model: unknown
  }) => Promise<ComposeGatewayInternalAuthResult>
  emitDiagnostic?: (diagnostic: GatewayLifecycleDiagnostic) => void
}>

const INTERNAL_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const OPAQUE_INTERNAL_ID_PATTERN = /^[\x21-\x7E]+$/
const MAX_RAW_LIFECYCLE_STREAM_EVENTS = 10_000
const MAX_OPAQUE_INTERNAL_ID_LENGTH = 512

function isValidInternalId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  if (value.length === 0) {
    return false
  }

  if (value !== value.trim()) {
    return false
  }

  return INTERNAL_ID_PATTERN.test(value)
}

function isValidOpaqueInternalId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  if (value.length === 0 || value.length > MAX_OPAQUE_INTERNAL_ID_LENGTH) {
    return false
  }

  if (value !== value.trim()) {
    return false
  }

  return OPAQUE_INTERNAL_ID_PATTERN.test(value)
}

function mapLifecycleStreamToInternalFrames(
  stream: AsyncIterable<unknown>,
  emitDiagnostic?: (diagnostic: GatewayLifecycleDiagnostic) => void,
): AsyncIterable<InternalGatewayStreamFrame> {
  return Object.freeze({
    async *[Symbol.asyncIterator](): AsyncIterableIterator<InternalGatewayStreamFrame> {
      let consumedRawEventCount = 0

      try {
        for await (const event of stream) {
          consumedRawEventCount += 1
          if (consumedRawEventCount > MAX_RAW_LIFECYCLE_STREAM_EVENTS) {
            emitDiagnostic?.(
              Object.freeze({
                code: 'gateway_lifecycle_stream_event_limit_exceeded',
              }),
            )
            yield Object.freeze({ type: 'error', errorCode: 'gateway_upstream_failed' })
            return
          }

          const frame = mapGatewayStreamEvent(event)
          if (frame === null) {
            continue
          }

          yield frame
        }
      } catch {
        emitDiagnostic?.(
          Object.freeze({
            code: 'gateway_lifecycle_stream_iteration_failed',
          }),
        )
        yield Object.freeze({ type: 'error', errorCode: 'gateway_upstream_failed' })
      }
    },
  })
}

export function createGatewayChatCompletionsService(
  dependencies: GatewayChatCompletionsServiceDependencies,
): GatewayChatCompletionsService {
  function runLifecycleRequest(
    input: HandleGatewayInternalRequestInput,
    normalizedModel: string,
    normalizedMessages: ReadonlyArray<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    toolConfig: GatewayChatCompletionsToolConfig | undefined,
  ): GatewayChatCompletionsServiceResult {
    try {
      const rawStream = dependencies.lifecycleService.executeInternalStreamingRequest({
        supplierUserId: input.supplierUserId,
        supplierAccountId: input.supplierAccountId,
        authId: input.authId,
        executionSessionId: input.executionSessionId,
        buyerUserId: input.buyerUserId,
        buyerApiKeyId: input.buyerApiKeyId,
        selectedTier: input.selectedTier,
        model: normalizedModel,
        messages: normalizedMessages,
        ...(toolConfig ? { toolConfig } : {}),
      })
      const stream = mapLifecycleStreamToInternalFrames(rawStream, dependencies.emitDiagnostic)

      return Object.freeze({ ok: true, stream })
    } catch {
      dependencies.emitDiagnostic?.(
        Object.freeze({
          code: 'gateway_lifecycle_invocation_failed',
          supplierUserId: input.supplierUserId,
          supplierAccountId: input.supplierAccountId,
        }),
      )
      return Object.freeze({
        ok: false,
        errorCode: 'gateway_upstream_failed',
      })
    }
  }

  return Object.freeze({
    handleInternalRequest(input: HandleGatewayInternalRequestInput): GatewayChatCompletionsServiceResult {
      const parseResult = normalizeGatewayChatCompletionsRequest(input.rawBody)
      if (!parseResult.ok) {
        return Object.freeze({
          ok: false,
          errorCode: parseResult.errorCode,
        })
      }

      if (!isValidInternalId(input.supplierUserId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_internal_invalid_supplier_user_id',
        })
      }

      if (!isValidInternalId(input.supplierAccountId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_internal_invalid_supplier_account_id',
        })
      }

      if (!isValidOpaqueInternalId(input.authId) || !isValidInternalId(input.executionSessionId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_upstream_failed',
        })
      }

      return runLifecycleRequest(input, parseResult.value.model, parseResult.value.messages, parseResult.value.toolConfig)
    },

    async handleInternalAuthenticatedRequest(
      input: HandleGatewayInternalAuthenticatedRequestInput,
    ): Promise<GatewayChatCompletionsServiceResult> {
      const parseResult = normalizeGatewayChatCompletionsRequest(input.rawBody)
      if (!parseResult.ok) {
        return Object.freeze({
          ok: false,
          errorCode: parseResult.errorCode,
        })
      }

      if (!isValidInternalId(input.supplierUserId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_internal_invalid_supplier_user_id',
        })
      }

      if (!isValidInternalId(input.supplierAccountId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_internal_invalid_supplier_account_id',
        })
      }

      if (!isValidOpaqueInternalId(input.authId) || !isValidInternalId(input.executionSessionId)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_upstream_failed',
        })
      }

      const authenticateInternalRequest = dependencies.authenticateInternalRequest ?? composeGatewayInternalAuth

      try {
        const authResult = await authenticateInternalRequest({
          presentedKey: input.presentedKey,
          storedHash: input.storedHash,
          buyerApiKeyStatus: input.buyerApiKeyStatus,
          model: parseResult.value.model,
        })

        if (!authResult.ok) {
          return Object.freeze({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
        }

        return runLifecycleRequest(input, authResult.model, parseResult.value.messages, parseResult.value.toolConfig)
      } catch {
        dependencies.emitDiagnostic?.(
          Object.freeze({
            code: 'gateway_internal_auth_invocation_failed',
          }),
        )
        return Object.freeze({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
      }
    },
  })
}
