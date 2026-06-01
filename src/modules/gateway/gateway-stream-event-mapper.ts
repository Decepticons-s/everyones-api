import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

export type InternalGatewayStreamFrame =
  | Readonly<{
      type: 'delta'
      delta: string
    }>
  | Readonly<{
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
  | Readonly<{
      type: 'usage'
      promptTokens: number
      completionTokens: number
    }>
  | Readonly<{
      type: 'done'
    }>
  | Readonly<{
      type: 'error'
      errorCode: 'gateway_upstream_failed'
    }>

const GATEWAY_UPSTREAM_FAILED_CODE = 'gateway_upstream_failed' as const
const MAX_GATEWAY_DELTA_LENGTH = 64 * 1024
const MAX_GATEWAY_TOOL_CALL_TEXT_LENGTH = 64 * 1024

function getUtf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function createUpstreamFailedFrame(): InternalGatewayStreamFrame {
  return Object.freeze({
    type: 'error',
    errorCode: GATEWAY_UPSTREAM_FAILED_CODE,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

export function mapGatewayStreamEvent(event: ConnectorStreamEvent | unknown): InternalGatewayStreamFrame | null {
  if (!isRecord(event) || !('type' in event)) {
    return createUpstreamFailedFrame()
  }

  const eventType = event.type
  if (typeof eventType !== 'string') {
    return createUpstreamFailedFrame()
  }

  switch (eventType) {
    case 'chunk': {
      const delta = event.delta
      if (typeof delta !== 'string' || getUtf8ByteLength(delta) > MAX_GATEWAY_DELTA_LENGTH) {
        return createUpstreamFailedFrame()
      }

      return Object.freeze({ type: 'delta', delta })
    }
    case 'tool_call_delta': {
      const toolCallDelta = event.toolCallDelta
      if (!isRecord(toolCallDelta) || typeof toolCallDelta.index !== 'number' || !Number.isInteger(toolCallDelta.index) || toolCallDelta.index < 0 || toolCallDelta.index > 128) {
        return createUpstreamFailedFrame()
      }
      const functionDelta = isRecord(toolCallDelta.function) ? toolCallDelta.function : null
      const normalizedFunction = functionDelta
        ? Object.freeze({
            ...(typeof functionDelta.name === 'string' && getUtf8ByteLength(functionDelta.name) <= MAX_GATEWAY_TOOL_CALL_TEXT_LENGTH ? { name: functionDelta.name } : {}),
            ...(typeof functionDelta.arguments === 'string' && getUtf8ByteLength(functionDelta.arguments) <= MAX_GATEWAY_TOOL_CALL_TEXT_LENGTH ? { arguments: functionDelta.arguments } : {}),
          })
        : undefined

      return Object.freeze({
        type: 'tool_call_delta' as const,
        toolCallDelta: Object.freeze({
          index: toolCallDelta.index,
          ...(typeof toolCallDelta.id === 'string' && getUtf8ByteLength(toolCallDelta.id) <= MAX_GATEWAY_TOOL_CALL_TEXT_LENGTH ? { id: toolCallDelta.id } : {}),
          ...(toolCallDelta.type === 'function' ? { type: 'function' as const } : {}),
          ...(normalizedFunction ? { function: normalizedFunction } : {}),
        }),
      })
    }
    case 'completed':
      return Object.freeze({ type: 'done' })
    case 'upstream_failed':
      return createUpstreamFailedFrame()
    case 'first_token':
      return null
    case 'usage_received': {
      const usage = event.usage
      if (!isRecord(usage)) {
        return null
      }
      const inputTokens = usage.inputTokens
      const outputTokens = usage.outputTokens
      if (typeof inputTokens !== 'number' || typeof outputTokens !== 'number') {
        return null
      }
      return Object.freeze({ type: 'usage', promptTokens: inputTokens, completionTokens: outputTokens })
    }
    default:
      return createUpstreamFailedFrame()
  }
}
