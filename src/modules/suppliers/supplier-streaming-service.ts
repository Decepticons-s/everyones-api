import { assertConnectorResultHasNoFinancialTruth } from '@/modules/connector/connector-boundary'
import { scrubSafeConnectorMessage } from '@/modules/connector/connector-safety'
import type {
  ConnectorChatMessage,
  ConnectorStreamEvent,
  ConnectorToolConfig,
  ExecuteStreamingRequest,
  SupplierConnector,
} from '@/modules/connector/supplier-connector'

import type { SupplierRepository } from './supplier-repository'

export type SupplierStreamingRequest = Readonly<{
  supplierUserId: string
  supplierAccountId: string
  authId: string
  executionSessionId: string
  model: string
  messages: readonly ConnectorChatMessage[]
  toolConfig?: ConnectorToolConfig
}>

export type SupplierStreamingService = Readonly<{
  executeStreamingRequest: (request: SupplierStreamingRequest) => AsyncIterable<ConnectorStreamEvent>
}>

type SupplierStreamingServiceDependencies = Readonly<{
  repository: Pick<SupplierRepository, 'findSupplierAccountById'>
  connector: Pick<SupplierConnector, 'executeStreamingRequest'>
}>

const INVALID_REQUEST_ERROR = 'supplier_account_not_found'
const CONNECTOR_OPERATION_FAILED_ERROR = 'supplier_connector_operation_failed'
const REDACTED_VALUE = '[redacted]'
const MAX_ID_LENGTH = 256
const MAX_MODEL_LENGTH = 256
const MAX_MESSAGES_COUNT = 256
const MAX_MESSAGE_CONTENT_LENGTH = 32_000
const MAX_UPSTREAM_REQUEST_ID_LENGTH = 256
const MAX_EVENT_OCCURRED_AT_LENGTH = 64
const MAX_CHUNK_DELTA_LENGTH = MAX_MESSAGE_CONTENT_LENGTH
const MAX_FAILURE_CODE_LENGTH = 128
const UPSTREAM_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/
const FAILURE_CODE_PATTERN = /^[a-z0-9_:-]+$/
const ISO_TIMESTAMP_WITH_OFFSET_PATTERN =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.(?<fraction>\d{1,9}))?(?<offset>Z|[+-]\d{2}:\d{2})$/
const DISALLOWED_STREAM_CHARACTER_PATTERN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const DISALLOWED_DELTA_FORMAT_OR_SEPARATOR_PATTERN = /[\p{Cf}\p{Zl}\p{Zp}]/u
const DISALLOWED_DELTA_CONTROL_PATTERN = /[\p{Cc}]/u
const ALLOWED_DELTA_CONTROL_CHARACTERS = Object.freeze(new Set(['\n', '\r', '\t']))

export function createSupplierStreamingService(dependencies: SupplierStreamingServiceDependencies): SupplierStreamingService {
  return Object.freeze({
    executeStreamingRequest: async function* (request: SupplierStreamingRequest): AsyncIterable<ConnectorStreamEvent> {
      assertValidStreamingRequest(request)

      const modelSnapshot = request.model
      const authIdSnapshot = request.authId
      const executionSessionIdSnapshot = request.executionSessionId
      const messagesSnapshot = snapshotMessages(request.messages)
      const toolConfigSnapshot = snapshotToolConfig(request.toolConfig)

      const account = await dependencies.repository.findSupplierAccountById(request.supplierAccountId)

      if (!account || account.supplierUserId !== request.supplierUserId || account.authId !== authIdSnapshot) {
        throw new Error(INVALID_REQUEST_ERROR)
      }

      const connectorRequest: ExecuteStreamingRequest = Object.freeze({
        supplierAccountId: account.id,
        connectorAccountRef: account.connectorAccountRef,
        authId: authIdSnapshot,
        executionSessionId: executionSessionIdSnapshot,
        provider: account.provider,
        model: modelSnapshot,
        messages: messagesSnapshot,
        ...(toolConfigSnapshot ? { toolConfig: toolConfigSnapshot } : {}),
        stream: true,
      })

      try {
        for await (const event of dependencies.connector.executeStreamingRequest(connectorRequest)) {
          const safeEvent = toSafeStreamEvent(event)
          assertConnectorResultHasNoFinancialTruth(safeEvent)
          yield safeEvent
        }
      } catch {
        throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
      }
    },
  })
}

function assertValidStreamingRequest(request: SupplierStreamingRequest): void {
  if (!isValidNonBlankString(request.supplierUserId, MAX_ID_LENGTH)) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  if (!isValidNonBlankString(request.supplierAccountId, MAX_ID_LENGTH)) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  if (!isValidNonBlankString(request.authId, MAX_ID_LENGTH)) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  if (!isValidNonBlankString(request.executionSessionId, MAX_ID_LENGTH)) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  if (!isValidNonBlankString(request.model, MAX_MODEL_LENGTH)) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  if (!Array.isArray(request.messages) || request.messages.length === 0 || request.messages.length > MAX_MESSAGES_COUNT) {
    throw new Error(INVALID_REQUEST_ERROR)
  }

  for (const message of request.messages) {
    if (!isValidChatMessage(message)) {
      throw new Error(INVALID_REQUEST_ERROR)
    }
  }
}

function isValidChatMessage(value: unknown): value is ConnectorChatMessage {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Partial<ConnectorChatMessage>
  if (candidate.role !== 'system' && candidate.role !== 'user' && candidate.role !== 'assistant') {
    return false
  }

  return isValidNonBlankString(candidate.content, MAX_MESSAGE_CONTENT_LENGTH)
}

function isValidNonBlankString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
}

function snapshotMessages(messages: readonly ConnectorChatMessage[]): readonly ConnectorChatMessage[] {
  const frozenMessages = messages.map((message) =>
    Object.freeze({
      role: message.role,
      content: message.content,
    }),
  )

  return Object.freeze(frozenMessages)
}

function snapshotToolConfig(toolConfig: ConnectorToolConfig | undefined): ConnectorToolConfig | undefined {
  if (!toolConfig) {
    return undefined
  }

  return deepFreezeJsonValue(JSON.parse(JSON.stringify(toolConfig))) as ConnectorToolConfig
}

function deepFreezeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => deepFreezeJsonValue(entry)))
  }

  if (value && typeof value === 'object') {
    return Object.freeze(
      Object.fromEntries(Object.entries(value).map(([key, entryValue]) => [key, deepFreezeJsonValue(entryValue)])),
    )
  }

  return value
}

function toSafeStreamEvent(event: ConnectorStreamEvent): ConnectorStreamEvent {
  try {
    switch (event.type) {
      case 'first_token':
        return Object.freeze({
          type: 'first_token' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
          upstreamRequestId: sanitizeUpstreamRequestId(event.upstreamRequestId),
        })
      case 'chunk':
        return Object.freeze({
          type: 'chunk' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
          delta: sanitizeChunkDelta(event.delta),
        })
      case 'tool_call_delta':
        return Object.freeze({
          type: 'tool_call_delta' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
          toolCallDelta: sanitizeToolCallDelta(event.toolCallDelta),
        })
      case 'usage_received': {
        if (!isUsagePayload(event.usage)) {
          throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
        }

        return Object.freeze({
          type: 'usage_received' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
          usage: Object.freeze({
            inputTokens: event.usage.inputTokens,
            outputTokens: event.usage.outputTokens,
            billableUnits: event.usage.billableUnits,
          }),
        })
      }
      case 'completed':
        return Object.freeze({
          type: 'completed' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
        })
      case 'upstream_failed': {
        if (!isSafeUpstreamFailedEventPayload(event)) {
          throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
        }

        return Object.freeze({
          type: 'upstream_failed' as const,
          occurredAt: sanitizeOccurredAt(event.occurredAt),
          retryable: event.retryable,
          afterFirstToken: event.afterFirstToken,
          failureCode: sanitizeFailureCode(event.failureCode),
          safeMessage: scrubSafeConnectorMessage(event.safeMessage),
        })
      }
      default:
        return assertNeverStreamEvent(event)
    }
  } catch {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }
}

function isUsagePayload(value: unknown): value is Extract<ConnectorStreamEvent, { type: 'usage_received' }>['usage'] {
  if (!value || typeof value !== 'object') {
    return false
  }

  const usageCandidate = value as Partial<Extract<ConnectorStreamEvent, { type: 'usage_received' }>['usage']>

  return (
    typeof usageCandidate.inputTokens === 'number' &&
    Number.isFinite(usageCandidate.inputTokens) &&
    typeof usageCandidate.outputTokens === 'number' &&
    Number.isFinite(usageCandidate.outputTokens) &&
    typeof usageCandidate.billableUnits === 'number' &&
    Number.isFinite(usageCandidate.billableUnits)
  )
}

function isSafeUpstreamFailedEventPayload(
  value: Extract<ConnectorStreamEvent, { type: 'upstream_failed' }>,
): value is Extract<ConnectorStreamEvent, { type: 'upstream_failed' }> {
  return (
    typeof value.retryable === 'boolean' &&
    typeof value.afterFirstToken === 'boolean' &&
    typeof value.failureCode === 'string' &&
    typeof value.safeMessage === 'string'
  )
}

function sanitizeOccurredAt(occurredAt: unknown): string {
  if (typeof occurredAt !== 'string') {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  if (
    occurredAt.length === 0 ||
    occurredAt.length > MAX_EVENT_OCCURRED_AT_LENGTH ||
    DISALLOWED_STREAM_CHARACTER_PATTERN.test(occurredAt) ||
    !ISO_TIMESTAMP_WITH_OFFSET_PATTERN.test(occurredAt)
  ) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  return occurredAt
}

function sanitizeChunkDelta(delta: unknown): string {
  if (typeof delta !== 'string') {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  if (delta.length === 0 || delta.length > MAX_CHUNK_DELTA_LENGTH) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  if (DISALLOWED_DELTA_FORMAT_OR_SEPARATOR_PATTERN.test(delta)) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  for (const character of delta) {
    if (DISALLOWED_DELTA_CONTROL_PATTERN.test(character) && !ALLOWED_DELTA_CONTROL_CHARACTERS.has(character)) {
      throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
    }
  }

  return delta
}

function sanitizeToolCallDelta(delta: unknown): NonNullable<Extract<ConnectorStreamEvent, { type: 'tool_call_delta' }>['toolCallDelta']> {
  if (!delta || typeof delta !== 'object') {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  const candidate = delta as Partial<Extract<ConnectorStreamEvent, { type: 'tool_call_delta' }>['toolCallDelta']>
  const index = candidate.index
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 128) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  const normalizedFunction = candidate.function
    ? Object.freeze({
        ...(candidate.function.name ? { name: sanitizeToolCallText(candidate.function.name, 256) } : {}),
        ...(candidate.function.arguments ? { arguments: sanitizeChunkDelta(candidate.function.arguments) } : {}),
      })
    : undefined

  return Object.freeze({
    index,
    ...(candidate.id ? { id: sanitizeToolCallText(candidate.id, 256) } : {}),
    ...(candidate.type ? { type: candidate.type === 'function' ? 'function' as const : failInvalidToolCallType() } : {}),
    ...(normalizedFunction ? { function: normalizedFunction } : {}),
  })
}

function sanitizeToolCallText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength || DISALLOWED_STREAM_CHARACTER_PATTERN.test(value)) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  return value
}

function failInvalidToolCallType(): never {
  throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
}

function sanitizeFailureCode(failureCode: unknown): string {
  if (typeof failureCode !== 'string') {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  const trimmedFailureCode = failureCode.trim()
  if (
    trimmedFailureCode.length === 0 ||
    trimmedFailureCode.length > MAX_FAILURE_CODE_LENGTH ||
    DISALLOWED_STREAM_CHARACTER_PATTERN.test(trimmedFailureCode) ||
    !FAILURE_CODE_PATTERN.test(trimmedFailureCode)
  ) {
    throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
  }

  return trimmedFailureCode
}

function sanitizeUpstreamRequestId(upstreamRequestId: unknown): string {
  if (typeof upstreamRequestId !== 'string') {
    return REDACTED_VALUE
  }

  const trimmedRequestId = upstreamRequestId.trim()

  if (
    trimmedRequestId.length === 0 ||
    trimmedRequestId.length > MAX_UPSTREAM_REQUEST_ID_LENGTH ||
    !UPSTREAM_REQUEST_ID_PATTERN.test(trimmedRequestId)
  ) {
    return REDACTED_VALUE
  }

  return trimmedRequestId
}

function assertNeverStreamEvent(event: never): never {
  throw new Error(`unsupported_connector_stream_event: ${String(event)}`)
}
