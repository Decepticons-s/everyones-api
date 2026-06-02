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
  resetV1MessagesRouteStateForTests,
  setV1MessagesChatCompletionsPosterForTests,
} from '../../app/api/v1/messages/route'
import { POST as POST_ALIAS } from '../../app/api/v1/v1/messages/route'

type InjectedGatewayHandler = Parameters<typeof setV1ChatCompletionsGatewayHandlerForTests>[0]

const VALID_JSON_CONTENT_LENGTH = '1048576'
const VALID_MESSAGES_BODY = Object.freeze({
  model: 'claude-3-5-sonnet',
  messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
})

function createMessagesRequest(
  body: Readonly<Record<string, unknown>>,
  authorization = 'Bearer eak_valid',
  url = 'http://localhost/api/v1/messages?beta=true',
): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: Object.freeze({
      authorization,
      'content-type': 'application/json',
      'content-length': VALID_JSON_CONTENT_LENGTH,
    }),
    body: JSON.stringify(body),
  })
}

function createAnthropicApiKeyMessagesRequest(
  body: Readonly<Record<string, unknown>>,
  apiKey = 'eak_valid',
  url = 'http://localhost/api/v1/messages',
): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: Object.freeze({
      'x-api-key': apiKey,
      'content-type': 'application/json',
      'content-length': VALID_JSON_CONTENT_LENGTH,
    }),
    body: JSON.stringify(body),
  })
}

function createRawMessagesRequest({
  body,
  headers,
  url = 'http://localhost/api/v1/messages?beta=true',
}: Readonly<{
  body: string
  headers: Readonly<Record<string, string>>
  url?: string
}>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers,
    body,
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

describe('api v1 messages route', () => {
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
    resetV1MessagesRouteStateForTests()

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

  test('rejects explicit beta=false before auth, DB, or downstream delegation', async () => {
    const poster = vi.fn(async () => NextResponse.json(Object.freeze({ success: false, data: null, error: 'sentinel' }), { status: 503 }))
    setV1MessagesChatCompletionsPosterForTests(poster)

    const response = await POST(createMessagesRequest(VALID_MESSAGES_BODY, 'Bearer eak_valid', 'http://localhost/api/v1/messages?beta=false'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })

    expect(poster).not.toHaveBeenCalled()
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('returns 401 for missing Authorization and does not allocate DB', async () => {
    const request = new NextRequest('http://localhost/api/v1/messages?beta=true', {
      method: 'POST',
      headers: Object.freeze({ 'content-type': 'application/json' }),
      body: JSON.stringify(VALID_MESSAGES_BODY),
    })

    const response = await POST(request)
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="everyones-api"')
    expect(body).toEqual({ success: false, data: null, error: 'unauthorized' })
    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('rejects invalid request boundaries and unsupported Anthropic features before DB', async () => {
    const requests = Object.freeze([
      createRawMessagesRequest({
        body: JSON.stringify(VALID_MESSAGES_BODY),
        headers: Object.freeze({ authorization: 'Bearer eak_valid', 'content-type': 'text/plain' }),
      }),
      createRawMessagesRequest({
        body: '{"model":',
        headers: Object.freeze({ authorization: 'Bearer eak_valid', 'content-type': 'application/json' }),
      }),
      createRawMessagesRequest({
        body: `{"model":"claude-3-5-sonnet","messages":[{"role":"user","content":"${'a'.repeat(1_048_577)}"}]}`,
        headers: Object.freeze({ authorization: 'Bearer eak_valid', 'content-type': 'application/json' }),
      }),
      createMessagesRequest(Object.freeze({ ...VALID_MESSAGES_BODY, max_tokens: 0 })),
      createMessagesRequest(Object.freeze({ ...VALID_MESSAGES_BODY, stop_sequences: Object.freeze(['stop']) })),
      createMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([
            Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'image', source: Object.freeze({}) })]) }),
          ]),
        }),
      ),
    ])

    for (const request of requests) {
      const response = await POST(request)
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body).toEqual({ success: false, data: null, error: 'invalid_request' })
    }

    expect(mocks.createDatabasePool).not.toHaveBeenCalled()
  })

  test('maps Anthropic messages to marketplace chat semantics and returns sanitized Messages JSON', async () => {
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
      model: 'claude-3-5-sonnet',
      messages: Object.freeze([
        Object.freeze({ role: 'system', content: 'You are concise.' }),
        Object.freeze({ role: 'user', content: 'Reply with hello.' }),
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

    const response = await POST(
      createMessagesRequest(
        Object.freeze({
          model: ' claude-3-5-sonnet ',
          system: ' You are concise. ',
          max_tokens: 64,
          messages: Object.freeze([Object.freeze({ role: 'user', content: ' Reply with hello. ' })]),
          stream: false,
        }),
      ),
    )
    const body = await response.json()
    const serializedBody = JSON.stringify(body)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      model: 'claude-3-5-sonnet',
      content: [{ type: 'text', text: 'hello world' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: 3,
        output_tokens: 2,
      },
    })
    expect(body.id).toMatch(/^msg_[0-9a-f-]{36}$/)
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'claude-3-5-sonnet' })
    expect(supplierRouteResolver).toHaveBeenCalledWith(
      Object.freeze({
        tier: 'pro',
        model: 'claude-3-5-sonnet',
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
    expect(serializedBody).not.toContain('max_tokens')
  })

  test('maps Anthropic tool result blocks to marketplace chat transcript semantics', async () => {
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
      model: 'claude-3-5-sonnet',
      messages: Object.freeze([
        Object.freeze({
          role: 'assistant',
          content: 'Tool call Bash (toolu_123):\n{"command":"pwd"}',
        }),
        Object.freeze({
          role: 'user',
          content: 'Here is the result.\nTool result toolu_123:\n/tmp/project',
        }),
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
            Object.freeze({ type: 'delta' as const, delta: 'tool result ok' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 10, completionTokens: 3 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([
            Object.freeze({
              role: 'assistant',
              content: Object.freeze([
                Object.freeze({
                  type: 'tool_use',
                  id: ' toolu_123 ',
                  name: 'Bash',
                  input: Object.freeze({ command: 'pwd' }),
                }),
              ]),
            }),
            Object.freeze({
              role: 'user',
              content: Object.freeze([
                Object.freeze({ type: 'text', text: ' Here is the result. ' }),
                Object.freeze({ type: 'tool_result', tool_use_id: ' toolu_123 ', content: ' /tmp/project ' }),
              ]),
            }),
          ]),
          stream: false,
        }),
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.content).toEqual([{ type: 'text', text: 'tool result ok' }])
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(JSON.stringify(body)).not.toContain('auth-id')
  })

  test('maps Anthropic tools to marketplace chat tool calls and returns tool_use JSON', async () => {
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

    const expectedTool = Object.freeze({
      type: 'function' as const,
      function: Object.freeze({
        name: 'Bash',
        description: 'execute shell commands',
        parameters: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            command: Object.freeze({ type: 'string' }),
          }),
          required: Object.freeze(['command']),
          additionalProperties: false,
        }),
      }),
    })
    const expectedChatBody = Object.freeze({
      model: 'gpt-5.5',
      messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
      stream: false,
      tools: Object.freeze([expectedTool]),
      tool_choice: Object.freeze({ type: 'function' as const, function: Object.freeze({ name: 'Bash' }) }),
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
                id: 'call_123',
                type: 'function' as const,
                function: Object.freeze({ name: 'Bash', arguments: '{"command":"pwd"}' }),
              }),
            }),
            Object.freeze({ type: 'usage' as const, promptTokens: 10, completionTokens: 3 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
          tools: Object.freeze([
            Object.freeze({
              name: 'Bash',
              description: 'execute shell commands',
              input_schema: Object.freeze({
                type: 'object',
                properties: Object.freeze({
                  command: Object.freeze({ type: 'string' }),
                }),
                required: Object.freeze(['command']),
                additionalProperties: false,
              }),
            }),
          ]),
          tool_choice: Object.freeze({ type: 'tool', name: 'Bash' }),
          stream: false,
        }),
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      model: 'gpt-5.5',
      content: [{ type: 'tool_use', id: 'call_123', name: 'Bash', input: { command: 'pwd' } }],
      stop_reason: 'tool_use',
      stop_sequence: null,
    })
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expectedChatBody }))
    expect(JSON.stringify(body)).not.toContain('auth-id')
  })

  test('accepts Anthropic x-api-key auth for Messages clients', async () => {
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

    setV1ChatCompletionsSupplierRouteResolverForTests(
      vi.fn(async () =>
        Object.freeze({
          supplierUserId: 'supplier-user-id',
          supplierAccountId: 'supplier-account-id',
          authId: 'auth-id',
        }),
      ),
    )
    setV1ChatCompletionsGatewayHandlerForTests(
      vi.fn<InjectedGatewayHandler>(async () =>
        Object.freeze({
          success: true,
          data: Object.freeze({
            frames: Object.freeze([
              Object.freeze({ type: 'delta' as const, delta: 'hello' }),
              Object.freeze({ type: 'usage' as const, promptTokens: 1, completionTokens: 1 }),
              Object.freeze({ type: 'done' as const }),
            ]),
          }),
        }),
      ),
    )

    const response = await POST(createAnthropicApiKeyMessagesRequest(VALID_MESSAGES_BODY, 'eak_valid'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'hello' }],
    })
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'claude-3-5-sonnet' })
  })

  test('accepts Claude Code /v1/messages path appended to the buyer base URL alias', async () => {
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

    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({
        success: true,
        data: Object.freeze({
          frames: Object.freeze([
            Object.freeze({ type: 'delta' as const, delta: 'alias ok' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 1, completionTokens: 1 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(
      vi.fn(async () =>
        Object.freeze({
          supplierUserId: 'supplier-user-id',
          supplierAccountId: 'supplier-account-id',
          authId: 'auth-id',
        }),
      ),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const workflowDescription = 'Workflow orchestration guidance. '.repeat(650).trim()
    const response = await POST_ALIAS(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          system: Object.freeze([Object.freeze({ type: 'text', text: ' You are concise. ' })]),
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: Object.freeze([Object.freeze({ type: 'text', text: ' Reply with hello. ' })]),
            }),
            Object.freeze({
              role: 'system',
              content: ' cwd=/Users/leo/everyones-api\nshell=bash ',
            }),
          ]),
          tools: Object.freeze([
            Object.freeze({ name: 'Bash', input_schema: Object.freeze({ type: 'object' }) }),
            Object.freeze({
              name: 'Workflow',
              description: workflowDescription,
              input_schema: Object.freeze({
                type: 'object',
                additionalProperties: false,
                properties: Object.freeze({
                  objective: Object.freeze({ type: 'string', description: 'Task objective.' }),
                }),
                required: Object.freeze(['objective']),
              }),
            }),
          ]),
          thinking: Object.freeze({ type: 'adaptive' }),
          context_management: Object.freeze({ edits: Object.freeze([]) }),
          output_config: Object.freeze({ effort: 'high' }),
          metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
          temperature: 0,
          max_tokens: 1024,
          stream: false,
        }),
        'eak_valid',
        'http://localhost/api/v1/v1/messages?beta=true',
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'alias ok' }],
    })
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'gpt-5.5' })
    expect(gatewayHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([
            Object.freeze({ role: 'system', content: 'You are concise.' }),
            Object.freeze({ role: 'user', content: 'Reply with hello.' }),
            Object.freeze({ role: 'system', content: 'cwd=/Users/leo/everyones-api\nshell=bash' }),
          ]),
          stream: false,
          tools: Object.freeze([
            Object.freeze({
              type: 'function',
              function: Object.freeze({
                name: 'Bash',
                parameters: Object.freeze({ type: 'object' }),
              }),
            }),
            Object.freeze({
              type: 'function',
              function: Object.freeze({
                name: 'Workflow',
                description: workflowDescription,
                parameters: Object.freeze({
                  type: 'object',
                  additionalProperties: false,
                  properties: Object.freeze({
                    objective: Object.freeze({ type: 'string', description: 'Task objective.' }),
                  }),
                  required: Object.freeze(['objective']),
                }),
              }),
            }),
          ]),
        }),
      }),
    )
  })

  test('routes Claude Code default Anthropic models to the production pool model', async () => {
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
            Object.freeze({ type: 'delta' as const, delta: 'default model ok' }),
            Object.freeze({ type: 'usage' as const, promptTokens: 4, completionTokens: 2 }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST_ALIAS(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          model: 'claude-opus-4-8',
          system: Object.freeze([
            Object.freeze({ type: 'text', text: ' Claude Code system prompt. ' }),
            Object.freeze({ type: 'text', text: ' x-anthropic-billing-header: cc_version=2.1.159 ' }),
          ]),
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: Object.freeze([
                Object.freeze({ type: 'text', text: ' Reply exactly: default-model-ok ' }),
                Object.freeze({ type: 'text', text: ' No extra words. ' }),
              ]),
            }),
          ]),
          tools: Object.freeze([
            Object.freeze({
              name: 'Bash',
              description: 'execute shell commands',
              input_schema: Object.freeze({ type: 'object' }),
            }),
          ]),
          thinking: Object.freeze({ type: 'adaptive' }),
          context_management: Object.freeze({ edits: Object.freeze([]) }),
          output_config: Object.freeze({ effort: 'high' }),
          metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
          max_tokens: 1024,
          stream: false,
        }),
        'eak_valid',
        'http://localhost/api/v1/v1/messages?beta=true',
      ),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      model: 'gpt-5.5',
      content: [{ type: 'text', text: 'default model ok' }],
    })
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'gpt-5.5' })
    expect(supplierRouteResolver).toHaveBeenCalledWith(
      Object.freeze({
        tier: 'pro',
        model: 'gpt-5.5',
        rawBody: expect.objectContaining({ model: 'gpt-5.5' }),
        buyerApiKeyId: 'buyer-key-id',
        buyerUserId: 'buyer-user-id',
      }),
    )
    expect(gatewayHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        rawBody: expect.objectContaining({ model: 'gpt-5.5' }),
      }),
    )
  })

  test('streams Anthropic Messages SSE events through marketplace chat execution', async () => {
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
            Object.freeze({ type: 'usage' as const, promptTokens: 2, completionTokens: 1 }),
            Object.freeze({ type: 'delta' as const, delta: 'lo' }),
            Object.freeze({ type: 'done' as const }),
          ]),
        }),
      }),
    )
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          ...VALID_MESSAGES_BODY,
          stream: true,
        }),
      ),
    )
    const bodyText = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(bodyText).toContain('event: message_start')
    expect(bodyText).toContain('event: content_block_start')
    expect(bodyText).toContain('event: content_block_delta')
    expect(bodyText).toContain('"type":"text_delta","text":"hel"')
    expect(bodyText).toContain('"type":"text_delta","text":"lo"')
    expect(bodyText).toContain('event: message_delta')
    expect(bodyText).toContain('event: message_stop')
    expect(bodyText).not.toContain('auth-id')
    expect(bodyText).not.toContain('supplier-account-id')
    expect(bodyText).not.toContain('executionSessionId')
    expect(supplierRouteResolver).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-3-5-sonnet' }))
    expect(gatewayHandler).toHaveBeenCalledWith(expect.objectContaining({ rawBody: expect.objectContaining({ stream: true }) }))
    expect(authenticate).toHaveBeenCalledWith({ presentedKey: 'eak_valid', model: 'claude-3-5-sonnet' })
  })

  test('streams Anthropic tool_use SSE events through marketplace chat execution', async () => {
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

    setV1ChatCompletionsSupplierRouteResolverForTests(
      vi.fn(async () =>
        Object.freeze({
          supplierUserId: 'supplier-user-id',
          supplierAccountId: 'supplier-account-id',
          authId: 'auth-id',
        }),
      ),
    )
    setV1ChatCompletionsGatewayHandlerForTests(
      vi.fn<InjectedGatewayHandler>(async () =>
        Object.freeze({
          success: true,
          data: Object.freeze({
            frames: Object.freeze([
              Object.freeze({
                type: 'tool_call_delta' as const,
                toolCallDelta: Object.freeze({
                  index: 0,
                  id: 'call_123',
                  type: 'function' as const,
                  function: Object.freeze({ name: 'Bash', arguments: '{"command":"' }),
                }),
              }),
              Object.freeze({
                type: 'tool_call_delta' as const,
                toolCallDelta: Object.freeze({
                  index: 0,
                  function: Object.freeze({ arguments: 'pwd"}' }),
                }),
              }),
              Object.freeze({ type: 'usage' as const, promptTokens: 10, completionTokens: 3 }),
              Object.freeze({ type: 'done' as const }),
            ]),
          }),
        }),
      ),
    )

    const response = await POST(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
          tools: Object.freeze([
            Object.freeze({
              name: 'Bash',
              input_schema: Object.freeze({
                type: 'object',
                properties: Object.freeze({ command: Object.freeze({ type: 'string' }) }),
                required: Object.freeze(['command']),
                additionalProperties: false,
              }),
            }),
          ]),
          tool_choice: Object.freeze({ type: 'tool', name: 'Bash' }),
          stream: true,
        }),
      ),
    )
    const bodyText = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(bodyText).toContain('"type":"tool_use","id":"call_123","name":"Bash","input":{}')
    expect(bodyText).toContain('"type":"input_json_delta","partial_json":"{\\"command\\":\\""')
    expect(bodyText).toContain('"type":"input_json_delta","partial_json":"pwd\\"}"')
    expect(bodyText).toContain('"stop_reason":"tool_use"')
    expect(bodyText).toContain('event: message_stop')
    expect(bodyText).not.toContain('auth-id')
  })

  test('returns streaming Anthropic Messages response before delegated OpenAI SSE closes', async () => {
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

    setV1MessagesChatCompletionsPosterForTests(async () =>
      new NextResponse(upstreamStream, {
        status: 200,
        headers: Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8' }),
      }),
    )

    const postPromise = POST(
      createAnthropicApiKeyMessagesRequest(
        Object.freeze({
          ...VALID_MESSAGES_BODY,
          stream: true,
        }),
      ),
    )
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
      throw new Error('expected_messages_stream_body')
    }

    const preludeText = await readStreamTextUntil(reader, (text) => text.includes('event: message_start'))
    expect(preludeText).toContain('event: message_start')

    getUpstreamController().enqueue(
      encoder.encode('data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"he"},"finish_reason":null}]}\n\n'),
    )
    const deltaText = await readStreamTextUntil(reader, (text) => text.includes('"type":"text_delta","text":"he"'))
    expect(deltaText).toContain('event: content_block_start')
    expect(deltaText).toContain('event: content_block_delta')

    getUpstreamController().enqueue(
      encoder.encode(
        'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      ),
    )
    getUpstreamController().close()

    const completionText = await readStreamTextUntil(reader, (text) => text.includes('event: message_stop'))
    expect(completionText).toContain('event: content_block_stop')
    expect(completionText).toContain('event: message_delta')
    expect(completionText).toContain('event: message_stop')
    expect(`${preludeText}${deltaText}${completionText}`).not.toContain('auth-id')
  })

  test('sanitizes delegated non-200 chat responses before returning', async () => {
    setV1MessagesChatCompletionsPosterForTests(async () =>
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

    const response = await POST(createMessagesRequest(VALID_MESSAGES_BODY))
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
            model: 'claude-3-5-sonnet',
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

    const supplierRouteResolver = vi.fn(async () =>
      Object.freeze({ supplierUserId: 'supplier-user-id', supplierAccountId: 'supplier-account-id', authId: 'auth-id' }),
    )
    const gatewayHandler = vi.fn<InjectedGatewayHandler>(async () =>
      Object.freeze({ success: true, data: Object.freeze({ frames: Object.freeze([]) }) }),
    )
    setV1ChatCompletionsSupplierRouteResolverForTests(supplierRouteResolver)
    setV1ChatCompletionsGatewayHandlerForTests(gatewayHandler)

    const response = await POST(createMessagesRequest(VALID_MESSAGES_BODY))
    const body = await response.json()

    expect(response.status).toBe(402)
    expect(body).toEqual({ success: false, data: null, error: 'insufficient_balance' })
    expect(supplierRouteResolver).not.toHaveBeenCalled()
    expect(gatewayHandler).not.toHaveBeenCalled()
  })

  test('returns 429 on the 21st authenticated Messages request before gateway execution', async () => {
    const sentinel = 'messages-rate-limited-handler-should-not-run'
    let gatewayInvocationCount = 0

    mocks.createGatewayBuyerKeyDbAuthService.mockReturnValue(
      Object.freeze({
        authenticate: vi.fn(async () =>
          Object.freeze({
            ok: true,
            model: 'claude-3-5-sonnet',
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

    const createRequest = (): NextRequest => createMessagesRequest(VALID_MESSAGES_BODY)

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
