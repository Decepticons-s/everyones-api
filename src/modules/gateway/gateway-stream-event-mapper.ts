import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

export type InternalGatewayStreamFrame =
  | Readonly<{
      type: 'delta'
      delta: string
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
