import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)

  return {
    loadConfig: vi.fn(),
    createDatabasePool: vi.fn(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    createBuyerApiKeyRepository: vi.fn(),
    createGatewayBuyerKeyDbAuthService: vi.fn(),
    createBillingRepository: vi.fn(),
    createSupplierRepository: vi.fn(),
    createMockSupplierConnector: vi.fn(),
    createCLIProxySidecarConnector: vi.fn(),
    createStructuredLog: vi.fn(() => 'structured-log'),
    poolEnd,
  }
})

vi.mock('@/config/env', () => ({
  loadConfig: mocks.loadConfig,
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: mocks.createDatabasePool,
  withDatabaseClient: mocks.withDatabaseClient,
}))

vi.mock('@/modules/buyer-keys/buyer-api-key-repository', () => ({
  createBuyerApiKeyRepository: mocks.createBuyerApiKeyRepository,
}))

vi.mock('@/modules/billing/billing-repository', () => ({
  createBillingRepository: mocks.createBillingRepository,
}))

vi.mock('@/modules/gateway/gateway-buyer-key-db-auth-service', () => ({
  createGatewayBuyerKeyDbAuthService: mocks.createGatewayBuyerKeyDbAuthService,
}))

vi.mock('@/modules/suppliers/supplier-repository', () => ({
  createSupplierRepository: mocks.createSupplierRepository,
}))

vi.mock('@/modules/connector/mock-supplier-connector', () => ({
  createMockSupplierConnector: mocks.createMockSupplierConnector,
}))

vi.mock('@/modules/connector/cliproxy-sidecar-connector', () => ({
  createCLIProxySidecarConnector: mocks.createCLIProxySidecarConnector,
}))

vi.mock('@/modules/observability/logger', () => ({
  createStructuredLog: mocks.createStructuredLog,
}))

import {
  resetV1ChatCompletionsRouteRateLimiterForTests,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsGatewayHandlerForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
} from '../../app/api/v1/chat/completions/route'
import {
  POST,
  resetV1ResponsesRouteStateForTests,
  setV1ResponsesChatCompletionsPosterForTests,
} from '../../app/api/v1/responses/route'

type InjectedGatewayHandler = Parameters<typeof setV1ChatCompletionsGatewayHandlerForTests>[0]

const VALID_JSON_CONTENT_LENGTH = '1048576'

function createResponsesRequest(body: Readonly<Record<string, unknown>>, authorization = 'Bearer eak_valid'): NextRequest {
  return new NextRequest('http://localhost/api/v1/responses', {
    method: 'POST',
    headers: Object.freeze({
      authorization,
      'content-type': 'application/json',
      'content-length': VALID_JSON_CONTENT_LENGTH,
    }),
    body: JSON.stringify(body),
  })
}

function delay(ms: number): Promise<'timeout'> {
  return new Promise((resolve) => {
    setTimeout(() => resolve('timeout'), ms)
  })
}

async function readStreamTextUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (text: string) => boolean,
): Promise<string> {
  const decoder = new TextDecoder()
  const chunks: string[] = []

  while (true) {
    const readResult = await reader.read()
    if (readResult.done) {
      return chunks.join('') + decoder.decode()
    }

    chunks.push(decoder.decode(readResult.value, { stream: true }))
    const text = chunks.join('')
    if (predicate(text)) {
      return text
    }
  }
}

describe('api v1 responses route', () => {
  beforeEach(() => {
    mocks.loadConfig.mockReset()
    mocks.createDatabasePool.mockReset()
    mocks.withDatabaseClient.mockReset()
    mocks.createBuyerApiKeyRepository.mockReset()
    mocks.createGatewayBuyerKeyDbAuthService.mockReset()
    mocks.createBillingRepository.mockReset()
    mocks.createSupplierRepository.mockReset()
    mocks.createMockSupplierConnector.mockReset()
    mocks.createCLIProxySidecarConnector.mockReset()
    mocks.createStructuredLog.mockReset()
    mocks.createStructuredLog.mockReturnValue('structured-log')
    mocks.poolEnd.mockClear()

    resetV1ChatCompletionsRouteStateForTests()
    resetV1ChatCompletionsRouteRateLimiterForTests()
    resetV1ResponsesRouteStateForTests()

    mocks.loadConfig.mockReturnValue(
      Object.freeze({
        databaseUrl: 'postgres://test',
        redisUrl: 'redis://test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'test',
        cliproxySidecar: null,
      }),
    )

    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: unknown) => Promise<unknown>) => {
      return await callback(Object.freeze({ query: vi.fn() }))
    })

    mocks.createBillingRepository.mockReturnValue(
      Object.freeze({
        getBuyerBalanceUsdCents: vi.fn(async () => 100_000),
        getTierPricing: vi.fn(async () => null),
        chargeForRequest: vi.fn(async () => undefined),
        creditSupplierShareForUsage: vi.fn(async () => undefined),
        adminTopUp: vi.fn(async () => 0),
      }),
    )

    mocks.createBuyerApiKeyRepository.mockReturnValue(Object.freeze({ findActiveForVerificationByPrefix: vi.fn() }))
    mocks.createSupplierRepository.mockReturnValue(Object.freeze({}))
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () => Object.freeze({ ok: false, errorCode: 'gateway_buyer_key_auth_rejected' })),
      }),
    )
  })

  test('returns 401 for missing Authorization and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/responses', {
      method: 'POST',
      headers: Object.freeze({ 'content-type': 'application/json' }),
      body: JSON.stringify(Object.freeze({ model: 'gpt-5.5', input: 'hi' })),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects oversized body using actual bytes when Content-Length is absent', async () => {
    const request = new NextRequest('http://localhost/api/v1/responses', {
      method: 'POST',
      headers: Object.freeze({
        authorization: 'Bearer eak_valid',
        'content-type': 'application/json',
      }),
      body: `{"model":"gpt-5.5","input":"${'a'.repeat(1_048_577)}"}`,
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('maps input to marketplace chat semantics and returns sanitized Responses JSON', async () => {
    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
      }),
    )
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with hello.' })]),
      stream: false,
    })

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)

    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta' as const, delta: 'hello ' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 3, completionTokens: 2 }),
            Object.freeze({ type: 'delta' as const, delta: 'world' }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(createResponsesRequest(Object.freeze({ model: ' gpt-5.5 ', input: ' Reply with hello. ', stream: false })))
    const body = await response.json()
    const serializedBody = JSON.stringify(body)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      object: 'response',
      status: 'completed',
      model: 'gpt-5.5',
      output_text: 'hello world',
      usage: {
        input_tokens: 3,
        output_tokens: 2,
        total_tokens: 5,
      },
    })
    expect(body.id).toMatch(/^resp_[0-9a-f-]{36}$/)
    expect(body.output[0].content[0]).toEqual({ type: 'output_text', text: 'hello world', annotations: [] })
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'gpt-5.5' })
    expect(supplierRouteResolver).toHaveBeenCalledWith(
      Object.freeze({
        tier: 'pro',
        model: 'gpt-5.5',
        rawBody: expectedChatBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )
    expect(gatewayHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody: expectedChatBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
        executionSessionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    )
    expect(serializedBody).not.toContain('auth-id')
    expect(serializedBody).not.toContain('supplier-account-id')
    expect(serializedBody).not.toContain('executionSessionId')
    expect(serializedBody).not.toContain('connectorAccountRef')
    expect(serializedBody).not.toContain('encryptedCredentialRef')
    expect(serializedBody).not.toContain('Bearer')
  })

  test('maps structured Responses text input items and instructions to marketplace chat semantics', async () => {
    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
      }),
    )
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([
        Object.freeze({ role: 'system', content: 'Use short sentences.' }),
        Object.freeze({ role: 'user', content: 'First request.\nSecond request.' }),
        Object.freeze({ role: 'assistant', content: 'Prior answer.' }),
      ]),
      stream: false,
    })

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta' as const, delta: 'structured ok' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 9, completionTokens: 3 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          instructions: ' Use short sentences. ',
          input: Object.freeze([
            Object.freeze({
              type: 'message',
              role: 'user',
              content: Object.freeze([
                Object.freeze({ type: 'input_text', text: ' First request. ' }),
                Object.freeze({ type: 'input_text', text: ' Second request. ' }),
              ]),
            }),
            Object.freeze({
              type: 'message',
              role: 'assistant',
              content: Object.freeze([Object.freeze({ type: 'output_text', text: ' Prior answer. ' })]),
            }),
          ]),
          stream: false,
        }),
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.output_text).toBe('structured ok')
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(JSON.stringify(body)).not.toContain('auth-id')
  })

  test('maps Responses function call output items to marketplace chat transcript semantics', async () => {
    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
      }),
    )
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([
        Object.freeze({ role: 'assistant', content: 'Function call exec_command (call_abc):\n{"cmd":"pwd"}' }),
        Object.freeze({ role: 'user', content: 'Function call output call_abc:\n/tmp/project' }),
        Object.freeze({ role: 'user', content: 'Continue.' }),
      ]),
      tools: Object.freeze([
        Object.freeze({
          type: 'function',
          function: Object.freeze({
            name: 'exec_command',
            parameters: Object.freeze({ type: 'object' }),
          }),
        }),
      ]),
      tool_choice: 'auto',
      stream: false,
    })

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta' as const, delta: 'tool transcript ok' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 10, completionTokens: 3 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: Object.freeze([
            Object.freeze({
              type: 'function_call',
              call_id: ' call_abc ',
              name: ' exec_command ',
              arguments: ' {"cmd":"pwd"} ',
              status: 'completed',
            }),
            Object.freeze({
              type: 'function_call_output',
              call_id: ' call_abc ',
              output: ' /tmp/project ',
              status: 'completed',
            }),
            Object.freeze({
              type: 'message',
              role: 'user',
              content: Object.freeze([Object.freeze({ type: 'input_text', text: ' Continue. ' })]),
            }),
          ]),
          tools: Object.freeze([Object.freeze({ type: 'function', name: 'exec_command' })]),
          tool_choice: 'auto',
          client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
          stream: false,
        }),
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.output_text).toBe('tool transcript ok')
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(JSON.stringify(body)).not.toContain('auth-id')
  })

  test('maps Responses function tools to marketplace chat execution and returns function_call JSON', async () => {
    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
      }),
    )
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use exec_command.' })]),
      tools: Object.freeze([
        Object.freeze({
          type: 'function',
          function: Object.freeze({
            name: 'exec_command',
            description: 'Execute a safe smoke command.',
            parameters: Object.freeze({
              type: 'object',
              properties: Object.freeze({
                cmd: Object.freeze({ type: 'string' }),
              }),
              required: Object.freeze(['cmd']),
              additionalProperties: false,
            }),
          }),
        }),
      ]),
      tool_choice: 'required',
      parallel_tool_calls: false,
      stream: false,
    })

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({
              type: 'tool_call_delta' as const,
              toolCallDelta: Object.freeze({
                index: 0,
                id: 'call_exec_123',
                type: 'function' as const,
                function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"pwd"}' }),
              }),
            }),
            Object.freeze({ type: 'usage' as const, promptTokens: 10, completionTokens: 5 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: Object.freeze([Object.freeze({ type: 'message', role: 'user', content: 'Use exec_command.' })]),
          tools: Object.freeze([
            Object.freeze({
              type: 'function',
              name: 'exec_command',
              description: 'Execute a safe smoke command.',
              parameters: Object.freeze({
                type: 'object',
                properties: Object.freeze({ cmd: Object.freeze({ type: 'string' }) }),
                required: Object.freeze(['cmd']),
                additionalProperties: false,
              }),
            }),
          ]),
          tool_choice: 'required',
          parallel_tool_calls: false,
          stream: false,
        }),
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      object: 'response',
      status: 'completed',
      output_text: '',
      output: [
        {
          type: 'function_call',
          status: 'completed',
          call_id: 'call_exec_123',
          name: 'exec_command',
          arguments: '{"cmd":"pwd"}',
        },
      ],
    })
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(JSON.stringify(body)).not.toContain('auth-id')
  })

  test('accepts usable chat completions with non-stop finish reasons from the delegated gateway', async () => {
    setV1ResponsesChatCompletionsPosterForTests(async () =>
      NextResponse.json(
        Object.freeze({
          id: 'chatcmpl_internal_should_not_escape',
          object: 'chat.completion',
          created: 1_700_000_000,
          model: 'gpt-5.5',
          choices: Object.freeze([
            Object.freeze({
              index: 0,
              message: Object.freeze({ role: 'assistant', content: 'partial answer' }),
              finish_reason: 'length',
            }),
          ]),
          usage: Object.freeze({
            prompt_tokens: 7,
            completion_tokens: 4,
            total_tokens: 11,
          }),
        }),
        { status: 200 },
      ),
    )

    const response = await POST(createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi' })))
    const body = await response.json()
    const serializedBody = JSON.stringify(body)

    expect(response.status).toBe(200)
    expect(body.output_text).toBe('partial answer')
    expect(body.usage).toEqual({ input_tokens: 7, output_tokens: 4, total_tokens: 11 })
    expect(serializedBody).not.toContain('chatcmpl_internal_should_not_escape')
  })

  test('streams Responses SSE events through marketplace chat execution', async () => {
    const authenticate = vi.fn(async ({ model }: { model: string }) =>
      Object.freeze({
        ok: true,
        model,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
        selectedTier: 'pro',
      }),
    )
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(Object.freeze({ authenticate }))

    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with hello.' })]),
      stream: true,
    })

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)

    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta' as const, delta: 'hel' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 3, completionTokens: 2 }),
            Object.freeze({ type: 'delta' as const, delta: 'lo' }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(createResponsesRequest(Object.freeze({ model: ' gpt-5.5 ', input: ' Reply with hello. ', stream: true })))
    const bodyText = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(bodyText).toContain('event: response.created')
    expect(bodyText).toContain('event: response.output_item.added')
    expect(bodyText).toContain('event: response.content_part.added')
    expect(bodyText).toContain('event: response.output_text.delta')
    expect(bodyText).toContain('"delta":"hel"')
    expect(bodyText).toContain('"delta":"lo"')
    expect(bodyText).toContain('event: response.output_text.done')
    expect(bodyText).toContain('"text":"hello"')
    expect(bodyText).toContain('event: response.completed')
    expect(bodyText).not.toContain('[DONE]')
    expect(bodyText).not.toContain('auth-id')
    expect(bodyText).not.toContain('supplier-account-id')
    expect(bodyText).not.toContain('executionSessionId')
    expect(bodyText).not.toContain('connectorAccountRef')
    expect(bodyText).not.toContain('encryptedCredentialRef')
    expect(bodyText).not.toContain('Bearer')
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'gpt-5.5' })
    expect(supplierRouteResolver).toHaveBeenCalledWith(
      Object.freeze({
        tier: 'pro',
        model: 'gpt-5.5',
        rawBody: expectedChatBody,
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
  })

  test('returns streaming Responses response before delegated OpenAI SSE closes', async () => {
    const encoder = new TextEncoder()
    const upstreamControllerRef: { current: ReadableStreamDefaultController<Uint8Array> | null } = { current: null }
    const getUpstreamController = (): ReadableStreamDefaultController<Uint8Array> => {
      if (upstreamControllerRef.current === null) {
        throw new Error('expected_upstream_controller')
      }
      return upstreamControllerRef.current
    }
    const upstreamStream = new ReadableStream<Uint8Array>({
      start(controller) {
        upstreamControllerRef.current = controller
        controller.enqueue(
          encoder.encode(
            'data: {"object":"chat.completion.chunk","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          ),
        )
      },
    })

    setV1ResponsesChatCompletionsPosterForTests(async () =>
      new NextResponse(upstreamStream, {
        status: 200,
        headers: Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8' }),
      }),
    )

    const postPromise = POST(createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'Reply briefly.', stream: true })))
    const earlyResult = await Promise.race([
      postPromise.then((response) => Object.freeze({ status: 'returned' as const, response })),
      delay(50).then(() => Object.freeze({ status: 'timeout' as const })),
    ])

    if (earlyResult.status === 'timeout') {
      getUpstreamController().enqueue(
        encoder.encode(
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        ),
      )
      getUpstreamController().close()
      await postPromise.catch(() => undefined)
    }

    expect(earlyResult.status).toBe('returned')
    if (earlyResult.status !== 'returned') {
      return
    }

    const response = earlyResult.response
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')

    const reader = response.body?.getReader()
    if (!reader) {
      throw new Error('expected_responses_stream_body')
    }

    const preludeText = await readStreamTextUntil(reader, (text) => text.includes('event: response.created'))
    expect(preludeText).toContain('event: response.created')

    getUpstreamController().enqueue(
      encoder.encode('data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"ok"},"finish_reason":null}]}\n\n'),
    )
    const deltaText = await readStreamTextUntil(reader, (text) => text.includes('"delta":"ok"'))
    expect(deltaText).toContain('event: response.output_item.added')
    expect(deltaText).toContain('event: response.content_part.added')
    expect(deltaText).toContain('event: response.output_text.delta')

    getUpstreamController().enqueue(
      encoder.encode(
        'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      ),
    )
    getUpstreamController().close()

    const completionText = await readStreamTextUntil(reader, (text) => text.includes('event: response.completed'))
    expect(completionText).toContain('event: response.output_text.done')
    expect(completionText).toContain('"text":"ok"')
    expect(completionText).toContain('event: response.completed')
    expect(`${preludeText}${deltaText}${completionText}`).not.toContain('auth-id')
  })

  test('sanitizes delegated non-200 chat responses before returning', async () => {
    setV1ResponsesChatCompletionsPosterForTests(async () =>
      NextResponse.json(
        Object.freeze({
          success: false,
          data: null,
          error: 'upstream_unavailable',
          raw: 'auth-id supplier-account-id executionSessionId connectorAccountRef encryptedCredentialRef bearer-token',
        }),
        { status: 503 },
      ),
    )

    const response = await POST(createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi' })))
    const bodyText = await response.text()

    expect(response.status).toBe(503)
    expect(JSON.parse(bodyText)).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(bodyText).not.toContain('raw')
    expect(bodyText).not.toContain('auth-id')
    expect(bodyText).not.toContain('supplier-account-id')
    expect(bodyText).not.toContain('executionSessionId')
    expect(bodyText).not.toContain('connectorAccountRef')
    expect(bodyText).not.toContain('encryptedCredentialRef')
    expect(bodyText).not.toContain('bearer-token')
  })

  test('returns insufficient balance before supplier routing or gateway execution', async () => {
    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )
    mocks.createBillingRepository.mockReturnValue(
      Object.freeze({
        getBuyerBalanceUsdCents: vi.fn(async () => 0),
        getTierPricing: vi.fn(async () => null),
        chargeForRequest: vi.fn(async () => undefined),
        creditSupplierShareForUsage: vi.fn(async () => undefined),
        adminTopUp: vi.fn(async () => 0),
      }),
    )

    const supplierRouteResolver = vi.fn(async () => Object.freeze({ supplierUserId: 'supplier-user-id', supplierAccountId: 'supplier-account-id', authId: 'auth-id' }))
    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () => Object.freeze({ success: true, data: Object.freeze({ frames: Object.freeze([]) }) }))
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi' })))
    const body = await response.json()

    expect(response.status).toBe(402)
    expect(body).toEqual({ success: false, data: null, error: 'insufficient_balance' })
    expect(supplierRouteResolver).not.toHaveBeenCalled()
    expect(gatewayHandler).not.toHaveBeenCalled()
  })

  test('returns sanitized upstream unavailable errors without leaking internal route details', async () => {
    const sentinel = 'raw-upstream-secret auth-id supplier-account-id executionSessionId connectorAccountRef encryptedCredentialRef bearer-token'

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'max',
          }),
        ),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(async () => {
      throw new Error(sentinel)
    })

    const response = await POST(createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi' })))
    const bodyText = await response.text()

    expect(response.status).toBe(503)
    expect(JSON.parse(bodyText)).toEqual({ success: false, data: null, error: 'upstream_unavailable' })
    expect(bodyText).not.toContain(sentinel)
    expect(bodyText).not.toContain('auth-id')
    expect(bodyText).not.toContain('supplier-account-id')
    expect(bodyText).not.toContain('executionSessionId')
    expect(bodyText).not.toContain('connectorAccountRef')
    expect(bodyText).not.toContain('encryptedCredentialRef')
    expect(bodyText).not.toContain('bearer-token')
  })

  test('returns 429 on the 21st authenticated Responses request before gateway execution', async () => {
    const sentinel = 'responses-rate-limited-handler-should-not-run'
    let gatewayInvocationCount = 0

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'gpt-5.5',
            buyerApiKeyId: 'buyer-key-id',
            buyerUserId: 'buyer-user-id',
            selectedTier: 'plus',
          }),
        ),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
      Object.freeze({
        supplierUserId: 'supplier-user-id',
        supplierAccountId: 'supplier-account-id',
        authId: 'auth-id',
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(async () => {
      gatewayInvocationCount += 1
      throw new Error(sentinel)
    })

    const createRequest = (): NextRequest => createResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'Reply with ok.' }))

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await POST(createRequest())
      expect(response.status).toBe(503)
    }

    const rateLimitedResponse = await POST(createRequest())
    const body = await rateLimitedResponse.json()

    expect(rateLimitedResponse.status).toBe(429)
    expect(rateLimitedResponse.headers.get('www-authenticate')).toBeNull()
    expect(body).toEqual({ success: false, data: null, error: 'rate_limited' })
    expect(JSON.stringify(body)).not.toContain(sentinel)
    expect(gatewayInvocationCount).toBe(20)
  })
})
