import { describe, expect, test, vi } from 'vitest'

import { createGatewayChatCompletionsService } from '@/modules/gateway/gateway-chat-completions-service'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'
import type { SupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'

describe('gateway chat completions service', () => {
  test('returns normalize error and does not call lifecycle for invalid request', () => {
    const executeInternalStreamingRequest = vi.fn()
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies SupplierGatewayLifecycleService,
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
      }) satisfies SupplierGatewayLifecycleService,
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
      }) satisfies SupplierGatewayLifecycleService,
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
      }) satisfies SupplierGatewayLifecycleService,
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
      }) satisfies SupplierGatewayLifecycleService,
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

  test('delegates once with internal ids and normalized model/messages, and preserves returned stream', () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'chunk', occurredAt: '2026-01-01T00:00:00.000Z', delta: 'hello' }
      },
    } as AsyncIterable<ConnectorStreamEvent>

    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies SupplierGatewayLifecycleService,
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
    expect(result.stream).toBe(lifecycleStream)
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('caller-owned raw body mutation after call does not affect delegated messages', () => {
    const executeInternalStreamingRequest = vi.fn(
      () =>
        ({
          async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
            // no-op
          },
        }) as AsyncIterable<ConnectorStreamEvent>,
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies SupplierGatewayLifecycleService,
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
