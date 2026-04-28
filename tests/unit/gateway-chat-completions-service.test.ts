import { describe, expect, test, vi } from 'vitest'

import { createGatewayChatCompletionsService } from '@/modules/gateway/gateway-chat-completions-service'
import type { InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

type GatewayLifecycleServiceDependency = Parameters<
  typeof createGatewayChatCompletionsService
>[0]['lifecycleService']

describe('gateway chat completions service', () => {
  test('returns normalize error and does not call lifecycle for invalid request', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: null,
      supplierUserId: 'user-1',
      supplierAccountId: 'account-1',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_body_not_object',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns invalid supplier user id for blank and does not call lifecycle', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: '   ',
      supplierAccountId: 'account-1',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_internal_invalid_supplier_user_id',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns invalid supplier account id for trim-drift and does not call lifecycle', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-1',
      supplierAccountId: ' account-1 ',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_internal_invalid_supplier_account_id',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns invalid supplier user id for malformed shape and does not call lifecycle', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user 1',
      supplierAccountId: 'account-1',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_internal_invalid_supplier_user_id',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns model not allowed and does not call lifecycle for disallowed normalized model', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: ' gpt-4o-mini ',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_model_not_allowed',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('delegates once with internal ids and normalized model/messages, and maps chunk/completed frames', async () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'chunk', occurredAt: '2026-01-01T00:00:00.000Z', delta: 'hello' }
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }

    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: '  gpt-5.5  ',
        stream: true,
        messages: [
          { role: 'user', content: ' hi ' },
          { role: 'assistant', content: ' there ' },
        ],
      },
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith({
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
      model: 'gpt-5.5',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'there' },
      ],
    })

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of result.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([
      { type: 'delta', delta: 'hello' },
      { type: 'done' },
    ])
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('filters first_token and usage_received events from returned stream', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield {
          type: 'first_token',
          occurredAt: '2026-01-01T00:00:00.000Z',
          upstreamRequestId: 'upstream-req-1',
        }
        yield {
          type: 'usage_received',
          occurredAt: '2026-01-01T00:00:01.000Z',
          usage: { inputTokens: 1, outputTokens: 2, billableUnits: 3 },
        }
        yield { type: 'chunk', occurredAt: '2026-01-01T00:00:02.000Z', delta: 'ok' }
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:03.000Z' }
      },
    }

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest: vi.fn(() => lifecycleStream),
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-4',
      supplierAccountId: 'account-4',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of result.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([
      { type: 'delta', delta: 'ok' },
      { type: 'done' },
    ])
  })

  test('redacts upstream_failed event to safe gateway error frame', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield {
          type: 'upstream_failed',
          occurredAt: '2026-01-01T00:00:00.000Z',
          retryable: true,
          afterFirstToken: false,
          failureCode: 'transport_error',
          safeMessage: 'should-not-leak',
        }
      },
    }

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest: vi.fn(() => lifecycleStream),
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-5',
      supplierAccountId: 'account-5',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of result.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([{ type: 'error', errorCode: 'gateway_upstream_failed' }])
  })

  test('emits one safe error and stops when raw lifecycle stream event budget is exceeded', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        for (let eventIndex = 0; eventIndex < 10_001; eventIndex += 1) {
          yield {
            type: 'first_token',
            occurredAt: '2026-01-01T00:00:00.000Z',
            upstreamRequestId: `upstream-${String(eventIndex)}`,
          }
        }
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest: vi.fn(() => lifecycleStream),
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-5a',
      supplierAccountId: 'account-5a',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of result.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([{ type: 'error', errorCode: 'gateway_upstream_failed' }])
  })

  test('fails closed to safe gateway error frame for malformed or unknown stream events', async () => {
    const malformedAndUnknownStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<unknown> {
        yield { type: 'unknown_event_type' }
        yield { delta: 'missing-type' }
      },
    }

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest: vi.fn(() => malformedAndUnknownStream),
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-6',
      supplierAccountId: 'account-6',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of result.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([
      { type: 'error', errorCode: 'gateway_upstream_failed' },
      { type: 'error', errorCode: 'gateway_upstream_failed' },
    ])
  })

  test('caller-owned raw body mutation after call does not affect delegated messages', () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        // no-op
      },
    }
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
    })

    const rawBody = {
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'original' }],
    }

    const result = service.handleInternalRequest({
      rawBody,
      supplierUserId: 'user-3',
      supplierAccountId: 'account-3',
    })

    rawBody.messages[0].content = 'mutated'

    expect(result.ok).toBe(true)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith({
      supplierUserId: 'user-3',
      supplierAccountId: 'account-3',
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'original' }],
    })
  })
})
