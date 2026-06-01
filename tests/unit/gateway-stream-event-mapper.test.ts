import { describe, expect, test } from 'vitest'

import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'
import { mapGatewayStreamEvent } from '@/modules/gateway/gateway-stream-event-mapper'

describe('mapGatewayStreamEvent', () => {
  test('maps chunk to a frozen delta frame without leaking extra fields', () => {
    // Arrange
    const event: ConnectorStreamEvent = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:00.000Z',
      delta: 'hello',
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'delta', delta: 'hello' })
    expect(Object.isFrozen(frame)).toBe(true)
    expect(JSON.stringify(frame)).not.toContain('occurredAt')
  })

  test('maps completed to a frozen done frame', () => {
    // Arrange
    const event: ConnectorStreamEvent = {
      type: 'completed',
      occurredAt: '2026-04-27T00:00:01.000Z',
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'done' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('maps tool_call_delta to a frozen frame without leaking event metadata', () => {
    // Arrange
    const event: ConnectorStreamEvent = {
      type: 'tool_call_delta',
      occurredAt: '2026-04-27T00:00:01.500Z',
      toolCallDelta: Object.freeze({
        index: 0,
        id: 'call_123',
        type: 'function',
        function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"pwd"}' }),
      }),
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({
      type: 'tool_call_delta',
      toolCallDelta: {
        index: 0,
        id: 'call_123',
        type: 'function',
        function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' },
      },
    })
    expect(Object.isFrozen(frame)).toBe(true)
    if (frame?.type !== 'tool_call_delta') {
      throw new Error('expected tool_call_delta frame')
    }
    expect(Object.isFrozen(frame.toolCallDelta)).toBe(true)
    expect(Object.isFrozen(frame.toolCallDelta.function)).toBe(true)
    expect(JSON.stringify(frame)).not.toContain('occurredAt')
  })

  test('maps upstream_failed to a frozen redacted error frame', () => {
    // Arrange
    const event: ConnectorStreamEvent = {
      type: 'upstream_failed',
      occurredAt: '2026-04-27T00:00:02.000Z',
      retryable: true,
      afterFirstToken: true,
      failureCode: 'provider_timeout',
      safeMessage: 'timeout while contacting supplier',
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
    expect(JSON.stringify(frame)).not.toContain('provider_timeout')
    expect(JSON.stringify(frame)).not.toContain('timeout while contacting supplier')
  })

  test('returns safe error for unknown string event type', () => {
    // Arrange
    const event: unknown = {
      type: 'unexpected_event',
      occurredAt: '2026-04-27T00:00:03.000Z',
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('ignores first_token persistence-only event', () => {
    // Arrange
    const firstTokenEvent: ConnectorStreamEvent = {
      type: 'first_token',
      occurredAt: '2026-04-27T00:00:03.000Z',
      upstreamRequestId: 'upstream-request-sensitive',
    }

    // Act
    const firstTokenFrame = mapGatewayStreamEvent(firstTokenEvent)

    // Assert
    expect(firstTokenFrame).toBeNull()
  })

  test('maps usage_received to a frozen usage frame with token counts', () => {
    // Arrange
    const usageEvent: ConnectorStreamEvent = {
      type: 'usage_received',
      occurredAt: '2026-04-27T00:00:04.000Z',
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        billableUnits: 30,
      },
    }

    // Act
    const usageFrame = mapGatewayStreamEvent(usageEvent)

    // Assert
    expect(usageFrame).toEqual({ type: 'usage', promptTokens: 10, completionTokens: 20 })
    expect(Object.isFrozen(usageFrame)).toBe(true)
  })

  test('maps unknown thrown input to a frozen safe error frame', () => {
    // Arrange
    const event = new Error('sensitive upstream stack details')

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
    expect(JSON.stringify(frame)).not.toContain('sensitive')
  })

  test('fails closed for malformed chunk event missing delta', () => {
    // Arrange
    const event: unknown = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:05.000Z',
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('fails closed for malformed chunk event with non-string delta', () => {
    // Arrange
    const event: unknown = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:06.000Z',
      delta: 123,
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('fails closed for oversized chunk delta', () => {
    // Arrange
    const oversizedDelta = 'a'.repeat(64 * 1024 + 1)
    const event: unknown = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:06.500Z',
      delta: oversizedDelta,
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('fails closed for malformed tool_call_delta event missing integer index', () => {
    // Arrange
    const event: unknown = {
      type: 'tool_call_delta',
      occurredAt: '2026-04-27T00:00:06.600Z',
      toolCallDelta: { index: '0', id: 'call_123' },
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('fails closed when UTF-8 byte length exceeds limit even if string length is within limit', () => {
    // Arrange
    const charLengthAtLimit = '中'.repeat(64 * 1024)
    expect(charLengthAtLimit.length).toBe(64 * 1024)
    expect(Buffer.byteLength(charLengthAtLimit, 'utf8')).toBeGreaterThan(64 * 1024)

    const event: unknown = {
      type: 'chunk',
      occurredAt: '2026-04-27T00:00:06.750Z',
      delta: charLengthAtLimit,
    }

    // Act
    const frame = mapGatewayStreamEvent(event)

    // Assert
    expect(frame).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frame)).toBe(true)
  })

  test('returns safe error for non-string type or persistence-only unknown shapes without valid discriminant', () => {
    // Arrange
    const nonStringTypeEvent: unknown = {
      type: 123,
      occurredAt: '2026-04-27T00:00:07.000Z',
      delta: 'ignored',
    }
    const unknownShapeWithoutType: unknown = {
      occurredAt: '2026-04-27T00:00:08.000Z',
      usage: { inputTokens: 1, outputTokens: 1, billableUnits: 2 },
    }

    // Act
    const frameFromNonStringType = mapGatewayStreamEvent(nonStringTypeEvent)
    const frameFromUnknownShape = mapGatewayStreamEvent(unknownShapeWithoutType)

    // Assert
    expect(frameFromNonStringType).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frameFromNonStringType)).toBe(true)
    expect(frameFromUnknownShape).toEqual({ type: 'error', errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(frameFromUnknownShape)).toBe(true)
  })
})
