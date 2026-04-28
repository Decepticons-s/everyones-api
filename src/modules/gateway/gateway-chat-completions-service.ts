import { isGatewayChatCompletionsModelAllowed } from '@/modules/gateway/gateway-chat-completions-model-allowlist'
import { normalizeGatewayChatCompletionsRequest } from '@/modules/gateway/gateway-chat-completions-request-contract'
import { mapGatewayStreamEvent, type InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import type { SupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'

export type HandleGatewayInternalRequestInput = Readonly<{
  rawBody: unknown
  supplierUserId: string
  supplierAccountId: string
}>

export type GatewayChatCompletionsServiceResult =
  | Readonly<{ ok: false; errorCode: string }>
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

type GatewayChatCompletionsServiceDependencies = Readonly<{
  lifecycleService: GatewayLifecycleLikeService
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
): AsyncIterable<InternalGatewayStreamFrame> {
  return Object.freeze({
    async *[Symbol.asyncIterator](): AsyncIterableIterator<InternalGatewayStreamFrame> {
      let consumedRawEventCount = 0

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

      const rawStream = dependencies.lifecycleService.executeInternalStreamingRequest({
        supplierUserId: input.supplierUserId,
        supplierAccountId: input.supplierAccountId,
        model: parseResult.value.model,
        messages: parseResult.value.messages,
      })
      const stream = mapLifecycleStreamToInternalFrames(rawStream)

      return Object.freeze({ ok: true, stream })
    },
  })
}
