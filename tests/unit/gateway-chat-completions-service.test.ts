import { describe, expect, test, vi } from 'vitest'

import {
  createGatewayChatCompletionsService,
  GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES,
} from '@/modules/gateway/gateway-chat-completions-service'
import type { ComposeGatewayInternalAuthResult } from '@/modules/gateway/gateway-internal-auth-composer'
import { GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES } from '@/modules/gateway/gateway-chat-completions-request-contract'
import type { InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'

type GatewayLifecycleServiceDependency = Parameters<
  typeof createGatewayChatCompletionsService
>[0]['lifecycleService']

type GatewayInternalAuthDependency = NonNullable<
  Parameters<typeof createGatewayChatCompletionsService>[0]['authenticateInternalRequest']
>

describe('gateway chat completions service', () => {
  test('exports a frozen finite internal rejection code list that includes canonical parse codes', () => {
    expect(Object.isFrozen(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES)).toBe(true)
    expect(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES).toEqual([
      ...GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES,
      'gateway_internal_invalid_supplier_user_id',
      'gateway_internal_invalid_supplier_account_id',
      'gateway_internal_auth_rejected',
      'gateway_upstream_failed',
    ])

    expect(Number.isFinite(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES.length)).toBe(true)
    expect(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES.length).toBeGreaterThan(0)

    const uniqueCodes = new Set(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES)
    expect(uniqueCodes.size).toBe(GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES.length)

    for (const code of GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES) {
      expect(typeof code).toBe('string')
      expect(code.length).toBeGreaterThan(0)
    }

    const hasObjectEntry = GATEWAY_INTERNAL_CHAT_COMPLETIONS_REJECTION_CODES.some(
      (entry) => typeof entry === 'object' && entry !== null,
    )
    expect(hasObjectEntry).toBe(false)
  })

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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_internal_invalid_supplier_user_id',
    })
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('calls lifecycle for any non-blank model (model passes through without allowlist check)', () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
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
        model: ' gpt-4o-mini ',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
    })

    expect(result.ok).toBe(true)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gpt-4o-mini' }),
    )
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns safe frozen rejection and emits diagnostic when lifecycle invocation throws synchronously', () => {
    const executeInternalStreamingRequest = vi.fn(() => {
      throw new Error('sensitive lifecycle failure message')
    })
    const emitDiagnostic = vi.fn()

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      emitDiagnostic,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-sync-err',
      supplierAccountId: 'account-sync-err',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(result)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('sensitive lifecycle failure message')
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_lifecycle_invocation_failed',
      supplierUserId: 'user-sync-err',
      supplierAccountId: 'account-sync-err',
    })
    expect(JSON.stringify(emitDiagnostic.mock.calls)).not.toContain('sensitive lifecycle failure message')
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
      authId: 'codex.user@example.com',
      executionSessionId: 'execution-session-2',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected valid result')
    }

    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith({
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
      authId: 'codex.user@example.com',
      executionSessionId: 'execution-session-2',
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

  test('delegates OpenAI chat tool-call transcripts as normalized text messages', () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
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
        model: 'gpt-5.5',
        tools: [{ type: 'function', function: { name: 'exec_command' } }],
        tool_choice: 'auto',
        messages: [
          { role: 'user', content: 'Check cwd.' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' } }],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '/Users/leo/everyones-api' },
        ],
      },
      supplierUserId: 'user-2',
      supplierAccountId: 'account-2',
      authId: 'auth-id',
      executionSessionId: 'execution-session-2',
    })

    expect(result.ok).toBe(true)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        toolConfig: {
          tools: [{ type: 'function', function: { name: 'exec_command' } }],
          toolChoice: 'auto',
        },
        messages: [
          { role: 'user', content: 'Check cwd.' },
          { role: 'assistant', content: 'Tool call exec_command (call_1):\n{"cmd":"pwd"}' },
          { role: 'user', content: 'Tool result call_1:\n/Users/leo/everyones-api' },
        ],
      }),
    )
  })

  test('maps first_token to null and usage_received to usage frame in returned stream', async () => {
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      { type: 'usage', promptTokens: 1, completionTokens: 2 },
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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

  test('emits one safe error, emits diagnostic, and stops when lifecycle iterator throws', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'chunk', occurredAt: '2026-01-01T00:00:00.000Z', delta: 'before-error' }
        throw new Error('sensitive iterator failure message')
      },
    }
    const emitDiagnostic = vi.fn()

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest: vi.fn(() => lifecycleStream),
      }) satisfies GatewayLifecycleServiceDependency,
      emitDiagnostic,
    })

    const result = service.handleInternalRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-iterator-err',
      supplierAccountId: 'account-iterator-err',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      { type: 'delta', delta: 'before-error' },
      { type: 'error', errorCode: 'gateway_upstream_failed' },
    ])
    expect(JSON.stringify(frames)).not.toContain('sensitive iterator failure message')
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_lifecycle_stream_iteration_failed',
    })
    expect(JSON.stringify(emitDiagnostic.mock.calls)).not.toContain('sensitive iterator failure message')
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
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

  test('authenticated entrypoint normalizes whitespace-padded model and calls auth then lifecycle', async () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.5' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: ' gpt-4o-mini ',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-disallowed-model',
      supplierAccountId: 'account-auth-disallowed-model',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(result.ok).toBe(true)
    expect(Object.isFrozen(result)).toBe(true)
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(authenticateInternalRequest).toHaveBeenCalledWith({
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
      model: 'gpt-4o-mini',
    })
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
  })

  test('internal authenticated entrypoint delegates once on auth success', async () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.5' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-ok',
      supplierAccountId: 'account-auth-ok',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(authenticateInternalRequest).toHaveBeenCalledWith({
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
      model: 'gpt-5.5',
    })
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
  })

  test('internal authenticated entrypoint delegates lifecycle with auth-returned model (no allowlist check)', async () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'not-allowed-model' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: '  gpt-5.5  ',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-disallowed-returned-model',
      supplierAccountId: 'account-auth-disallowed-returned-model',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(result.ok).toBe(true)
    expect(Object.isFrozen(result)).toBe(true)
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(authenticateInternalRequest).toHaveBeenCalledWith({
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
      model: 'gpt-5.5',
    })
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'not-allowed-model' }),
    )
  })

  test('internal authenticated entrypoint delegates lifecycle using auth-approved canonical model', async () => {
    const lifecycleStream: AsyncIterable<ConnectorStreamEvent> = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'completed', occurredAt: '2026-01-01T00:00:01.000Z' }
      },
    }
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.3-codex' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
    })

    await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-canonical-model',
      supplierAccountId: 'account-auth-canonical-model',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(authenticateInternalRequest).toHaveBeenCalledWith({
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
      model: 'gpt-5.5',
    })
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith({
      supplierUserId: 'user-auth-canonical-model',
      supplierAccountId: 'account-auth-canonical-model',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      model: 'gpt-5.3-codex',
      messages: [{ role: 'user', content: 'hello' }],
    })
  })

  test('internal authenticated entrypoint fails closed and does not call lifecycle on auth rejection', async () => {
    const executeInternalStreamingRequest = vi.fn()
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-reject',
      supplierAccountId: 'account-auth-reject',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'inactive',
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
    expect(Object.isFrozen(result)).toBe(true)
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
  })

  test('internal authenticated entrypoint fails closed safely when auth hook throws', async () => {
    const executeInternalStreamingRequest = vi.fn()
    const emitDiagnostic = vi.fn()
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(async () => {
      throw new Error('sensitive auth failure message')
    })

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
      emitDiagnostic,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-throw',
      supplierAccountId: 'account-auth-throw',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
    expect(JSON.stringify(result)).not.toContain('sensitive auth failure message')
    expect(executeInternalStreamingRequest).not.toHaveBeenCalled()
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_internal_auth_invocation_failed',
    })
  })

  test('internal authenticated entrypoint fails closed with safe rejection when lifecycle invocation throws after auth success', async () => {
    const emitDiagnostic = vi.fn()
    const executeInternalStreamingRequest = vi.fn(() => {
      throw new Error('sensitive authenticated lifecycle invocation failure')
    })
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.5' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
      emitDiagnostic,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-lifecycle-throw',
      supplierAccountId: 'account-auth-lifecycle-throw',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_upstream_failed' })
    expect(Object.isFrozen(result)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('sensitive authenticated lifecycle invocation failure')
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_lifecycle_invocation_failed',
      supplierUserId: 'user-auth-lifecycle-throw',
      supplierAccountId: 'account-auth-lifecycle-throw',
    })
  })

  test('internal authenticated entrypoint emits one safe error frame when lifecycle stream iteration throws after auth success', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        yield { type: 'chunk', occurredAt: '2026-01-01T00:00:00.000Z', delta: 'before-auth-stream-error' }
        throw new Error('sensitive authenticated lifecycle stream iteration failure')
      },
    }
    const emitDiagnostic = vi.fn()
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.5' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
      emitDiagnostic,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-stream-throw',
      supplierAccountId: 'account-auth-stream-throw',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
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
      { type: 'delta', delta: 'before-auth-stream-error' },
      { type: 'error', errorCode: 'gateway_upstream_failed' },
    ])
    expect(JSON.stringify(frames)).not.toContain('sensitive authenticated lifecycle stream iteration failure')
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_lifecycle_stream_iteration_failed',
    })
  })

  test('internal authenticated entrypoint emits diagnostic when lifecycle stream exceeds raw event limit', async () => {
    const lifecycleStream = {
      async *[Symbol.asyncIterator](): AsyncIterableIterator<ConnectorStreamEvent> {
        for (let eventIndex = 0; eventIndex < 10_001; eventIndex += 1) {
          yield {
            type: 'first_token',
            occurredAt: '2026-01-01T00:00:00.000Z',
            upstreamRequestId: `upstream-auth-${String(eventIndex)}`,
          }
        }
      },
    }
    const emitDiagnostic = vi.fn()
    const executeInternalStreamingRequest = vi.fn(() => lifecycleStream)
    const authenticateInternalRequest: GatewayInternalAuthDependency = vi.fn(
      async () => Object.freeze({ ok: true, model: 'gpt-5.5' } satisfies ComposeGatewayInternalAuthResult),
    )

    const service = createGatewayChatCompletionsService({
      lifecycleService: Object.freeze({
        executeInternalStreamingRequest,
      }) satisfies GatewayLifecycleServiceDependency,
      authenticateInternalRequest,
      emitDiagnostic,
    })

    const result = await service.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: 'user-auth-stream-limit',
      supplierAccountId: 'account-auth-stream-limit',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      presentedKey: 'ek_test_123',
      storedHash: 'hash_123',
      buyerApiKeyStatus: 'active',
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
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith({
      code: 'gateway_lifecycle_stream_event_limit_exceeded',
    })
    expect(JSON.stringify(emitDiagnostic.mock.calls)).not.toContain('upstream-auth-')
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
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
    })

    rawBody.messages[0].content = 'mutated'

    expect(result.ok).toBe(true)
    expect(executeInternalStreamingRequest).toHaveBeenCalledTimes(1)
    expect(executeInternalStreamingRequest).toHaveBeenCalledWith({
      supplierUserId: 'user-3',
      supplierAccountId: 'account-3',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'original' }],
    })
  })
})
