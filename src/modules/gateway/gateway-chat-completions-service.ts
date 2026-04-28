import { isGatewayChatCompletionsModelAllowed } from '@/modules/gateway/gateway-chat-completions-model-allowlist'
import {
  GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES,
  normalizeGatewayChatCompletionsRequest,
  type GatewayChatCompletionsParseErrorCode,
} from '@/modules/gateway/gateway-chat-completions-request-contract'
import { mapGatewayStreamEvent, type InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import type { SupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'

export type HandleGatewayInternalRequestInput = Readonly<{
  rawBody: unknown
  supplierUserId: string
  supplierAccountId: string
}>

const GATEWAY_INTERNAL_ONLY_REJECTION_CODES = [
  'gateway_internal_invalid_supplier_user_id',
  'gateway_internal_invalid_supplier_account_id',
  'gateway_chat_completions_model_not_allowed',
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

type GatewayChatCompletionsServiceDependencies = Readonly<{
  lifecycleService: GatewayLifecycleLikeService
  emitDiagnostic?: (diagnostic: GatewayLifecycleDiagnostic) => void
}>

const INTERNAL_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const MAX_RAW_LIFECYCLE_STREAM_EVENTS = 10_000

function isValidInternalId(value: string): boolean {
  if (value.length === 0) {
    return false
  }

  if (value !== value.trim()) {
    return false
  }

  return INTERNAL_ID_PATTERN.test(value)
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

      if (!isGatewayChatCompletionsModelAllowed(parseResult.value.model)) {
        return Object.freeze({
          ok: false,
          errorCode: 'gateway_chat_completions_model_not_allowed',
        })
      }

      try {
        const rawStream = dependencies.lifecycleService.executeInternalStreamingRequest({
          supplierUserId: input.supplierUserId,
          supplierAccountId: input.supplierAccountId,
          model: parseResult.value.model,
          messages: parseResult.value.messages,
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
    },
  })
}
