import { loadEnvConfig } from '@next/env'

type SmokeCheck =
  | Readonly<{ name: 'cpa-router-health'; status: 'ok' }>
  | Readonly<{ name: 'cpa-router-protected-endpoints'; status: 'ok' }>
  | Readonly<{ name: 'cpa-router-public-inference'; status: 'ok' }>
  | Readonly<{ name: 'gateway-models'; status: 'ok'; modelCount: number; smokeModelListed: boolean }>
  | Readonly<{ name: 'gateway-chat-completions'; status: 'ok'; contentLength: number }>
  | Readonly<{ name: 'gateway-chat-completions-tool-transcript'; status: 'ok'; contentLength: number; matchedExpectedText: boolean }>
  | Readonly<{ name: 'gateway-chat-completions-tool-output'; status: 'ok'; toolName: string; argumentLength: number }>
  | Readonly<{ name: 'gateway-chat-completions-stream'; status: 'ok'; eventCount: number; contentLength: number }>
  | Readonly<{ name: 'gateway-responses'; status: 'ok'; contentLength: number }>
  | Readonly<{ name: 'gateway-responses-stream'; status: 'ok'; eventCount: number; contentLength: number }>
  | Readonly<{ name: 'gateway-responses-tool-call'; status: 'ok'; toolName: string; argumentLength: number }>
  | Readonly<{ name: 'gateway-responses-tool-call-stream'; status: 'ok'; eventCount: number; partialJsonLength: number }>
  | Readonly<{ name: 'gateway-anthropic-messages'; status: 'ok'; contentLength: number }>
  | Readonly<{ name: 'gateway-anthropic-messages-v1-alias'; status: 'ok'; contentLength: number }>
  | Readonly<{ name: 'gateway-anthropic-messages-tool-use'; status: 'ok'; toolName: string; inputKeyCount: number }>
  | Readonly<{ name: 'gateway-anthropic-messages-stream'; status: 'ok'; eventCount: number; contentLength: number }>
  | Readonly<{ name: 'gateway-anthropic-messages-tool-use-stream'; status: 'ok'; eventCount: number; partialJsonLength: number }>

export type PublicGatewaySmokeEnv = Readonly<{
  buyerBaseUrl: string
  buyerApiKey: string
  smokeModel: string
  smokePrompt: string
  cpaRouterBaseUrl: string | null
}>

export type PublicGatewaySmokeResult = Readonly<{
  status: 'ok'
  checks: readonly SmokeCheck[]
  nextStep: string
}>

type PublicGatewaySmokeDependencies = Readonly<{
  env: PublicGatewaySmokeEnv
  fetch?: typeof fetch
}>

const DEFAULT_SMOKE_PROMPT = 'Reply with one short sentence.'
const CHAT_TOOL_TRANSCRIPT_EXPECTED_TEXT = 'chat-tool-transcript-ok'
const RESPONSES_SMOKE_INSTRUCTIONS = 'You are a concise smoke-test assistant.'
const ANTHROPIC_MESSAGES_SMOKE_SYSTEM = 'You are a concise smoke-test assistant.'
const ANTHROPIC_VERSION = '2023-06-01'
const REQUEST_TIMEOUT_MS = 30_000
const MAX_RESPONSE_BODY_BYTES = 128 * 1024
const NEXT_STEP_MESSAGE = 'Use BUYER_BASE_URL and BUYER_API_KEY as the client baseURL/key after this smoke passes.'

export function readPublicGatewaySmokeEnv(env: Readonly<Record<string, string | undefined>> = process.env): PublicGatewaySmokeEnv {
  const buyerBaseUrl = readRequiredEnvValue(env, 'BUYER_BASE_URL')
  const buyerApiKey = readRequiredEnvValue(env, 'BUYER_API_KEY')
  const smokeModel = readRequiredEnvValue(env, 'SMOKE_MODEL')
  const smokePrompt = (env.SMOKE_PROMPT ?? DEFAULT_SMOKE_PROMPT).trim() || DEFAULT_SMOKE_PROMPT
  const cpaRouterBaseUrl = (env.CPA_ROUTER_BASE_URL ?? '').trim()

  assertSafeBearerToken(buyerApiKey, 'BUYER_API_KEY')

  return Object.freeze({
    buyerBaseUrl: normalizeBuyerBaseUrl(buyerBaseUrl),
    buyerApiKey,
    smokeModel,
    smokePrompt,
    cpaRouterBaseUrl: cpaRouterBaseUrl ? normalizeCpaRouterBaseUrl(cpaRouterBaseUrl) : null,
  })
}

export async function runPublicGatewaySmoke(dependencies: PublicGatewaySmokeDependencies): Promise<PublicGatewaySmokeResult> {
  const fetchImplementation = dependencies.fetch ?? fetch
  const checks: SmokeCheck[] = []

  if (dependencies.env.cpaRouterBaseUrl !== null) {
    checks.push(await checkCpaRouterHealth(fetchImplementation, dependencies.env.cpaRouterBaseUrl))
    checks.push(await checkCpaRouterProtectedEndpoints(fetchImplementation, dependencies.env.cpaRouterBaseUrl))
    if (isPublicCpaRouterBaseUrl(dependencies.env.cpaRouterBaseUrl)) {
      checks.push(await checkCpaRouterPublicInference(fetchImplementation, dependencies.env))
    }
  }

  checks.push(await checkGatewayModels(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayChatCompletions(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayChatCompletionsToolTranscript(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayChatCompletionsToolOutput(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayStreamingChatCompletions(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayResponses(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayStreamingResponses(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayResponsesToolCall(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayStreamingResponsesToolCall(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayAnthropicMessages(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayAnthropicMessagesV1Alias(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayAnthropicMessagesToolUse(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayStreamingAnthropicMessages(fetchImplementation, dependencies.env))
  checks.push(await checkGatewayStreamingAnthropicMessagesToolUse(fetchImplementation, dependencies.env))

  return Object.freeze({
    status: 'ok' as const,
    checks: Object.freeze(checks),
    nextStep: NEXT_STEP_MESSAGE,
  })
}

export function serializePublicGatewaySmokeResult(result: PublicGatewaySmokeResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizePublicGatewaySmokeError(error: unknown, sensitiveValues: readonly string[]): Error {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const exactRedactedMessage = sensitiveValues
    .filter((value) => value.length > 0)
    .reduce((message, sensitiveValue) => message.replaceAll(sensitiveValue, '[REDACTED]'), rawMessage)
  const tokenLikeRedactedMessage = exactRedactedMessage.replace(
    /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/gi,
    '[REDACTED]',
  )

  return new Error(tokenLikeRedactedMessage.replace(/eak_[A-Za-z0-9_-]+/g, '[REDACTED]'))
}

async function checkCpaRouterHealth(fetchImplementation: typeof fetch, cpaRouterBaseUrl: string): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${cpaRouterBaseUrl}/health`, {
    method: 'GET',
    headers: Object.freeze({ accept: 'application/json' }),
  })

  if (response.status !== 200) {
    throw new Error('CPA router health smoke failed.')
  }

  const body = await readJson(response)
  if (!isPlainObject(body) || body.ok !== true || body.service !== 'cpa-router') {
    throw new Error('CPA router health smoke returned an unexpected payload.')
  }

  return Object.freeze({ name: 'cpa-router-health' as const, status: 'ok' as const })
}

async function checkCpaRouterProtectedEndpoints(fetchImplementation: typeof fetch, cpaRouterBaseUrl: string): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${cpaRouterBaseUrl}/supplier-accounts/refresh-health`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: '{}',
  })

  if (response.status !== 401) {
    throw new Error('CPA router protected endpoint smoke expected HTTP 401 without bearer auth.')
  }

  return Object.freeze({ name: 'cpa-router-protected-endpoints' as const, status: 'ok' as const })
}

async function checkCpaRouterPublicInference(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.cpaRouterBaseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({ 'content-type': 'application/json', accept: 'application/json' }),
    body: JSON.stringify({
      model: env.smokeModel,
      messages: [{ role: 'user', content: 'Reply exactly: tunnel-bypass-check' }],
      stream: false,
    }),
  })

  if (response.status !== 401 && response.status !== 404) {
    throw new Error('CPA router public inference smoke expected HTTP 401 or 404 without marketplace gateway auth.')
  }

  return Object.freeze({ name: 'cpa-router-public-inference' as const, status: 'ok' as const })
}

function isPublicCpaRouterBaseUrl(cpaRouterBaseUrl: string): boolean {
  const hostname = new URL(cpaRouterBaseUrl).hostname.toLowerCase()

  return hostname !== 'cpa-router' && !isLocalhost(hostname)
}

async function checkGatewayModels(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/models`, {
    method: 'GET',
    headers: createBuyerHeaders(env.buyerApiKey),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway models smoke failed.')
  }

  const body = await readJson(response)
  if (!isPlainObject(body) || body.object !== 'list' || !Array.isArray(body.data)) {
    throw new Error('Public gateway models smoke returned an unexpected payload.')
  }

  const models = body.data
    .filter((candidate): candidate is Readonly<{ id: string }> => isPlainObject(candidate) && typeof candidate.id === 'string')
    .map((candidate) => candidate.id)

  if (models.length === 0) {
    throw new Error('Public gateway models smoke returned no models.')
  }

  return Object.freeze({
    name: 'gateway-models' as const,
    status: 'ok' as const,
    modelCount: models.length,
    smokeModelListed: models.includes(env.smokeModel),
  })
}

async function checkGatewayChatCompletions(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      messages: [{ role: 'user', content: env.smokePrompt }],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway chat completions smoke failed.')
  }

  const body = await readJson(response)
  const content = readFirstChatContent(body)
  if (content === null) {
    throw new Error('Public gateway chat completions smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-chat-completions' as const,
    status: 'ok' as const,
    contentLength: content.length,
  })
}

async function checkGatewayChatCompletionsToolTranscript(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      tools: [
        {
          type: 'function',
          function: {
            name: 'exec_command',
            description: 'Smoke-test transcript placeholder. The gateway does not execute this tool.',
            parameters: { type: 'object' },
          },
        },
      ],
      tool_choice: 'auto',
      parallel_tool_calls: true,
      messages: [
        { role: 'user', content: `Use the transcript and reply with exactly: ${CHAT_TOOL_TRANSCRIPT_EXPECTED_TEXT}` },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_smoke_pwd',
              type: 'function',
              function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_smoke_pwd', content: '/tmp/everyones-api-smoke' },
        { role: 'user', content: 'Now answer exactly with the requested text.' },
      ],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway chat completions tool transcript smoke failed.')
  }

  const body = await readJson(response)
  const content = readFirstChatContent(body)
  if (content === null) {
    throw new Error('Public gateway chat completions tool transcript smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-chat-completions-tool-transcript' as const,
    status: 'ok' as const,
    contentLength: content.length,
    matchedExpectedText: content.trim() === CHAT_TOOL_TRANSCRIPT_EXPECTED_TEXT,
  })
}

async function checkGatewayChatCompletionsToolOutput(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      tools: [
        {
          type: 'function',
          function: {
            name: 'exec_command',
            description: 'Smoke-test tool call output placeholder. The gateway does not execute this tool.',
            parameters: {
              type: 'object',
              properties: {
                cmd: { type: 'string', enum: ['pwd'] },
              },
              required: ['cmd'],
              additionalProperties: false,
            },
            strict: true,
          },
        },
      ],
      tool_choice: { type: 'function', function: { name: 'exec_command' } },
      parallel_tool_calls: false,
      messages: [{ role: 'user', content: 'Use the exec_command tool with cmd set to pwd.' }],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway chat completions tool output smoke failed.')
  }

  const body = await readJson(response)
  const toolCall = readFirstChatToolCall(body)
  if (toolCall === null || toolCall.name !== 'exec_command' || toolCall.arguments.length === 0) {
    throw new Error('Public gateway chat completions tool output smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-chat-completions-tool-output' as const,
    status: 'ok' as const,
    toolName: toolCall.name,
    argumentLength: toolCall.arguments.length,
  })
}

async function checkGatewayStreamingChatCompletions(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      accept: 'text/event-stream',
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      messages: [{ role: 'user', content: env.smokePrompt }],
      stream: true,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway streaming chat completions smoke failed.')
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error('Public gateway streaming chat completions smoke was not SSE.')
  }

  const sse = parseSseDataEvents(await readBoundedResponseText(response))
  if (!sse.done || sse.content.length === 0 || sse.eventCount === 0) {
    throw new Error('Public gateway streaming chat completions smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-chat-completions-stream' as const,
    status: 'ok' as const,
    eventCount: sse.eventCount,
    contentLength: sse.content.length,
  })
}

async function checkGatewayResponses(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/responses`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      instructions: RESPONSES_SMOKE_INSTRUCTIONS,
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: env.smokePrompt }],
        },
      ],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway Responses smoke failed.')
  }

  const body = await readJson(response)
  const outputText = readResponsesOutputText(body)
  if (outputText === null) {
    throw new Error('Public gateway Responses smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-responses' as const,
    status: 'ok' as const,
    contentLength: outputText.length,
  })
}

async function checkGatewayStreamingResponses(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/responses`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      accept: 'text/event-stream',
      'content-type': 'application/json',
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      instructions: RESPONSES_SMOKE_INSTRUCTIONS,
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: env.smokePrompt }],
        },
      ],
      stream: true,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway streaming Responses smoke failed.')
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error('Public gateway streaming Responses smoke was not SSE.')
  }

  const sse = parseResponsesSseEvents(await readBoundedResponseText(response))
  if (!sse.done || sse.content.length === 0 || sse.eventCount === 0) {
    throw new Error('Public gateway streaming Responses smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-responses-stream' as const,
    status: 'ok' as const,
    eventCount: sse.eventCount,
    contentLength: sse.content.length,
  })
}

async function checkGatewayResponsesToolCall(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/responses`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      'content-type': 'application/json',
    }),
    body: JSON.stringify(createResponsesToolCallSmokeBody(env, false)),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway Responses tool call smoke failed.')
  }

  const body = await readJson(response)
  const toolCall = readFirstResponsesFunctionCall(body)
  if (toolCall === null || toolCall.name !== 'exec_command' || !toolCall.arguments.includes('"cmd"')) {
    throw new Error('Public gateway Responses tool call smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-responses-tool-call' as const,
    status: 'ok' as const,
    toolName: toolCall.name,
    argumentLength: toolCall.arguments.length,
  })
}

async function checkGatewayStreamingResponsesToolCall(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/responses`, {
    method: 'POST',
    headers: Object.freeze({
      ...createBuyerHeaders(env.buyerApiKey),
      accept: 'text/event-stream',
      'content-type': 'application/json',
    }),
    body: JSON.stringify(createResponsesToolCallSmokeBody(env, true)),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway streaming Responses tool call smoke failed.')
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error('Public gateway streaming Responses tool call smoke was not SSE.')
  }

  const sse = parseResponsesToolCallSseEvents(await readBoundedResponseText(response))
  if (!sse.done || sse.toolName !== 'exec_command' || !sse.partialJson.includes('"cmd"')) {
    throw new Error('Public gateway streaming Responses tool call smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-responses-tool-call-stream' as const,
    status: 'ok' as const,
    eventCount: sse.eventCount,
    partialJsonLength: sse.partialJson.length,
  })
}

async function checkGatewayAnthropicMessages(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/messages`, {
    method: 'POST',
    headers: Object.freeze({
      accept: 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
      'x-api-key': env.buyerApiKey,
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      system: ANTHROPIC_MESSAGES_SMOKE_SYSTEM,
      max_tokens: 64,
      messages: [{ role: 'user', content: env.smokePrompt }],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway Anthropic Messages smoke failed.')
  }

  const body = await readJson(response)
  const content = readFirstAnthropicMessageText(body)
  if (content === null) {
    throw new Error('Public gateway Anthropic Messages smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-anthropic-messages' as const,
    status: 'ok' as const,
    contentLength: content.length,
  })
}

async function checkGatewayAnthropicMessagesV1Alias(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/v1/messages`, {
    method: 'POST',
    headers: Object.freeze({
      accept: 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
      'x-api-key': env.buyerApiKey,
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      system: [{ type: 'text', text: ANTHROPIC_MESSAGES_SMOKE_SYSTEM }],
      max_tokens: 64,
      messages: [{ role: 'user', content: [{ type: 'text', text: env.smokePrompt }] }],
      stream: false,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway Anthropic Messages v1 alias smoke failed.')
  }

  const body = await readJson(response)
  const content = readFirstAnthropicMessageText(body)
  if (content === null) {
    throw new Error('Public gateway Anthropic Messages v1 alias smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-anthropic-messages-v1-alias' as const,
    status: 'ok' as const,
    contentLength: content.length,
  })
}

async function checkGatewayAnthropicMessagesToolUse(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/messages`, {
    method: 'POST',
    headers: Object.freeze({
      accept: 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
      'x-api-key': env.buyerApiKey,
    }),
    body: JSON.stringify(createAnthropicToolUseSmokeBody(env)),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway Anthropic Messages tool_use smoke failed.')
  }

  const body = await readJson(response)
  const toolUse = readFirstAnthropicToolUse(body)
  if (toolUse === null || toolUse.name !== 'exec_command' || !('cmd' in toolUse.input)) {
    throw new Error('Public gateway Anthropic Messages tool_use smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-anthropic-messages-tool-use' as const,
    status: 'ok' as const,
    toolName: toolUse.name,
    inputKeyCount: Object.keys(toolUse.input).length,
  })
}

async function checkGatewayStreamingAnthropicMessages(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/messages`, {
    method: 'POST',
    headers: Object.freeze({
      accept: 'text/event-stream',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
      'x-api-key': env.buyerApiKey,
    }),
    body: JSON.stringify({
      model: env.smokeModel,
      system: ANTHROPIC_MESSAGES_SMOKE_SYSTEM,
      max_tokens: 64,
      messages: [{ role: 'user', content: env.smokePrompt }],
      stream: true,
    }),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway streaming Anthropic Messages smoke failed.')
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error('Public gateway streaming Anthropic Messages smoke was not SSE.')
  }

  const sse = parseAnthropicMessageSseEvents(await readBoundedResponseText(response))
  if (!sse.done || sse.content.length === 0 || sse.eventCount === 0) {
    throw new Error('Public gateway streaming Anthropic Messages smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-anthropic-messages-stream' as const,
    status: 'ok' as const,
    eventCount: sse.eventCount,
    contentLength: sse.content.length,
  })
}

async function checkGatewayStreamingAnthropicMessagesToolUse(fetchImplementation: typeof fetch, env: PublicGatewaySmokeEnv): Promise<SmokeCheck> {
  const response = await request(fetchImplementation, `${env.buyerBaseUrl}/messages`, {
    method: 'POST',
    headers: Object.freeze({
      accept: 'text/event-stream',
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
      'x-api-key': env.buyerApiKey,
    }),
    body: JSON.stringify(Object.freeze({ ...createAnthropicToolUseSmokeBody(env), stream: true })),
  })

  if (response.status !== 200) {
    throw new Error('Public gateway streaming Anthropic Messages tool_use smoke failed.')
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error('Public gateway streaming Anthropic Messages tool_use smoke was not SSE.')
  }

  const sse = parseAnthropicToolUseSseEvents(await readBoundedResponseText(response))
  if (!sse.done || sse.toolName !== 'exec_command' || !sse.partialJson.includes('"cmd"')) {
    throw new Error('Public gateway streaming Anthropic Messages tool_use smoke returned an unexpected payload.')
  }

  return Object.freeze({
    name: 'gateway-anthropic-messages-tool-use-stream' as const,
    status: 'ok' as const,
    eventCount: sse.eventCount,
    partialJsonLength: sse.partialJson.length,
  })
}

async function request(fetchImplementation: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    return await fetchImplementation(url, Object.freeze({ ...init, signal: controller.signal }))
  } finally {
    clearTimeout(timeout)
  }
}

function createBuyerHeaders(buyerApiKey: string): HeadersInit {
  return Object.freeze({
    authorization: `Bearer ${buyerApiKey}`,
    accept: 'application/json',
  })
}

async function readJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.startsWith('application/json')) {
    throw new Error('Smoke response was not JSON.')
  }

  const text = await readBoundedResponseText(response)
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error('Smoke response was malformed JSON.')
  }
}

async function readBoundedResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let byteLength = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      const body = new Uint8Array(byteLength)
      let offset = 0
      for (const chunk of chunks) {
        body.set(chunk, offset)
        offset += chunk.byteLength
      }
      return new TextDecoder().decode(body)
    }

    byteLength += value.byteLength
    if (byteLength > MAX_RESPONSE_BODY_BYTES) {
      await reader.cancel()
      throw new Error('Smoke response body exceeded the safety limit.')
    }
    chunks.push(value)
  }
}

function readFirstChatContent(body: unknown): string | null {
  if (!isPlainObject(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    return null
  }

  const firstChoice = body.choices[0]
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return null
  }

  return typeof firstChoice.message.content === 'string' ? firstChoice.message.content : null
}

function readFirstChatToolCall(body: unknown): Readonly<{ name: string; arguments: string }> | null {
  if (!isPlainObject(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    return null
  }

  const firstChoice = body.choices[0]
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message) || !Array.isArray(firstChoice.message.tool_calls)) {
    return null
  }

  const firstToolCall = firstChoice.message.tool_calls[0]
  if (!isPlainObject(firstToolCall) || firstToolCall.type !== 'function' || !isPlainObject(firstToolCall.function)) {
    return null
  }

  if (typeof firstToolCall.function.name !== 'string' || typeof firstToolCall.function.arguments !== 'string') {
    return null
  }

  return Object.freeze({ name: firstToolCall.function.name, arguments: firstToolCall.function.arguments })
}

function readResponsesOutputText(body: unknown): string | null {
  if (!isPlainObject(body) || body.object !== 'response' || body.status !== 'completed') {
    return null
  }

  return typeof body.output_text === 'string' && body.output_text.length > 0 ? body.output_text : null
}

function createResponsesToolCallSmokeBody(env: PublicGatewaySmokeEnv, stream: boolean): Readonly<Record<string, unknown>> {
  return Object.freeze({
    model: env.smokeModel,
    input: Object.freeze([
      Object.freeze({
        type: 'message',
        role: 'user',
        content: Object.freeze([Object.freeze({ type: 'input_text', text: 'Use the exec_command tool with cmd set to pwd.' })]),
      }),
    ]),
    tools: Object.freeze([
      Object.freeze({
        type: 'function',
        name: 'exec_command',
        description: 'Smoke-test tool call output placeholder. The gateway does not execute this tool.',
        parameters: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            cmd: Object.freeze({ type: 'string', enum: Object.freeze(['pwd']) }),
          }),
          required: Object.freeze(['cmd']),
          additionalProperties: false,
        }),
      }),
    ]),
    tool_choice: 'required',
    parallel_tool_calls: false,
    stream,
  })
}

function readFirstResponsesFunctionCall(body: unknown): Readonly<{ name: string; arguments: string }> | null {
  if (!isPlainObject(body) || body.object !== 'response' || body.status !== 'completed' || !Array.isArray(body.output)) {
    return null
  }

  const firstFunctionCall = body.output.find((item): item is Readonly<Record<string, unknown>> => isPlainObject(item) && item.type === 'function_call')
  if (!firstFunctionCall || typeof firstFunctionCall.name !== 'string' || typeof firstFunctionCall.arguments !== 'string') {
    return null
  }

  return Object.freeze({ name: firstFunctionCall.name, arguments: firstFunctionCall.arguments })
}

function parseResponsesSseEvents(rawBody: string): Readonly<{ eventCount: number; content: string; done: boolean }> {
  const chunks: string[] = []
  let eventCount = 0
  let done = false
  const normalizedBody = rawBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const dataLines = eventBlock
      .split(/\n/u)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith('data:'))

    if (dataLines.length === 0) {
      continue
    }

    eventCount += 1
    const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
    let parsed: unknown
    try {
      parsed = JSON.parse(data) as unknown
    } catch {
      throw new Error('Public gateway streaming Responses smoke returned malformed SSE JSON.')
    }

    if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
      throw new Error('Public gateway streaming Responses smoke returned an unexpected SSE event.')
    }

    if (parsed.type === 'response.output_text.delta') {
      if (typeof parsed.delta === 'string') {
        chunks.push(parsed.delta)
      }
      continue
    }

    if (parsed.type === 'response.completed') {
      done = true
    }
  }

  return Object.freeze({ eventCount, content: chunks.join(''), done })
}

function parseResponsesToolCallSseEvents(rawBody: string): Readonly<{ eventCount: number; toolName: string | null; partialJson: string; done: boolean }> {
  let eventCount = 0
  let toolName: string | null = null
  let partialJson = ''
  let done = false
  const normalizedBody = rawBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const lines = eventBlock.split(/\n/u).map((line) => line.trimEnd())
    const eventName = lines.find((line) => line.startsWith('event:'))?.slice('event:'.length).trim()
    const dataLines = lines.filter((line) => line.startsWith('data:'))

    if (!eventName || dataLines.length === 0) {
      continue
    }

    eventCount += 1
    const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
    let parsed: unknown
    try {
      parsed = JSON.parse(data) as unknown
    } catch {
      throw new Error('Public gateway streaming Responses tool call smoke returned malformed SSE JSON.')
    }

    if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
      throw new Error('Public gateway streaming Responses tool call smoke returned an unexpected SSE event.')
    }

    if (eventName === 'response.output_item.added' && isPlainObject(parsed.item) && parsed.item.type === 'function_call' && typeof parsed.item.name === 'string') {
      toolName = parsed.item.name
      continue
    }

    if (eventName === 'response.function_call_arguments.delta' && typeof parsed.delta === 'string') {
      partialJson += parsed.delta
      continue
    }

    if (eventName === 'response.completed') {
      done = true
    }
  }

  return Object.freeze({ eventCount, toolName, partialJson, done })
}

function parseSseDataEvents(rawBody: string): Readonly<{ eventCount: number; content: string; done: boolean }> {
  const chunks: string[] = []
  let eventCount = 0
  let done = false
  const normalizedBody = rawBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const dataLines = eventBlock
      .split(/\n/u)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith('data:'))

    if (dataLines.length === 0) {
      continue
    }

    eventCount += 1
    const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
    if (data === '[DONE]') {
      done = true
      continue
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(data) as unknown
    } catch {
      throw new Error('Public gateway streaming chat completions smoke returned malformed SSE JSON.')
    }

    const delta = readFirstChatDeltaContent(parsed)
    if (delta !== null) {
      chunks.push(delta)
    }
  }

  return Object.freeze({ eventCount, content: chunks.join(''), done })
}

function readFirstChatDeltaContent(body: unknown): string | null {
  if (!isPlainObject(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    return null
  }

  const firstChoice = body.choices[0]
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.delta)) {
    return null
  }

  return typeof firstChoice.delta.content === 'string' ? firstChoice.delta.content : null
}

function readFirstAnthropicMessageText(body: unknown): string | null {
  if (!isPlainObject(body) || body.type !== 'message' || body.role !== 'assistant' || !Array.isArray(body.content)) {
    return null
  }

  const firstContent = body.content[0]
  if (!isPlainObject(firstContent) || firstContent.type !== 'text') {
    return null
  }

  return typeof firstContent.text === 'string' ? firstContent.text : null
}

function createAnthropicToolUseSmokeBody(env: PublicGatewaySmokeEnv): Readonly<Record<string, unknown>> {
  return Object.freeze({
    model: env.smokeModel,
    system: ANTHROPIC_MESSAGES_SMOKE_SYSTEM,
    max_tokens: 64,
    tools: Object.freeze([
      Object.freeze({
        name: 'exec_command',
        description: 'Smoke-test tool call output placeholder. The gateway does not execute this tool.',
        input_schema: Object.freeze({
          type: 'object',
          properties: Object.freeze({
            cmd: Object.freeze({ type: 'string', enum: Object.freeze(['pwd']) }),
          }),
          required: Object.freeze(['cmd']),
          additionalProperties: false,
        }),
      }),
    ]),
    tool_choice: Object.freeze({ type: 'tool', name: 'exec_command' }),
    messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use the exec_command tool with cmd set to pwd.' })]),
    stream: false,
  })
}

function readFirstAnthropicToolUse(body: unknown): Readonly<{ name: string; input: Readonly<Record<string, unknown>> }> | null {
  if (!isPlainObject(body) || body.type !== 'message' || body.role !== 'assistant' || !Array.isArray(body.content)) {
    return null
  }

  const firstContent = body.content[0]
  if (!isPlainObject(firstContent) || firstContent.type !== 'tool_use' || typeof firstContent.name !== 'string' || !isPlainObject(firstContent.input)) {
    return null
  }

  return Object.freeze({ name: firstContent.name, input: firstContent.input })
}

function parseAnthropicMessageSseEvents(rawBody: string): Readonly<{ eventCount: number; content: string; done: boolean }> {
  const chunks: string[] = []
  let eventCount = 0
  let done = false
  const normalizedBody = rawBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const lines = eventBlock.split(/\n/u).map((line) => line.trimEnd())
    const eventName = lines.find((line) => line.startsWith('event:'))?.slice('event:'.length).trim()
    const dataLines = lines.filter((line) => line.startsWith('data:'))

    if (!eventName || dataLines.length === 0) {
      continue
    }

    eventCount += 1
    const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
    let parsed: unknown
    try {
      parsed = JSON.parse(data) as unknown
    } catch {
      throw new Error('Public gateway streaming Anthropic Messages smoke returned malformed SSE JSON.')
    }

    if (eventName === 'content_block_delta') {
      const text = readAnthropicTextDelta(parsed)
      if (text !== null) {
        chunks.push(text)
      }
    }

    if (eventName === 'message_stop') {
      done = true
    }
  }

  return Object.freeze({ eventCount, content: chunks.join(''), done })
}

function parseAnthropicToolUseSseEvents(rawBody: string): Readonly<{ eventCount: number; toolName: string | null; partialJson: string; done: boolean }> {
  let eventCount = 0
  let toolName: string | null = null
  let partialJson = ''
  let done = false
  const normalizedBody = rawBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const lines = eventBlock.split(/\n/u).map((line) => line.trimEnd())
    const eventName = lines.find((line) => line.startsWith('event:'))?.slice('event:'.length).trim()
    const dataLines = lines.filter((line) => line.startsWith('data:'))

    if (!eventName || dataLines.length === 0) {
      continue
    }

    eventCount += 1
    const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
    let parsed: unknown
    try {
      parsed = JSON.parse(data) as unknown
    } catch {
      throw new Error('Public gateway streaming Anthropic Messages tool_use smoke returned malformed SSE JSON.')
    }

    if (eventName === 'content_block_start') {
      const candidate = readAnthropicToolUseStartName(parsed)
      if (candidate !== null) {
        toolName = candidate
      }
    }

    if (eventName === 'content_block_delta') {
      const delta = readAnthropicInputJsonDelta(parsed)
      if (delta !== null) {
        partialJson += delta
      }
    }

    if (eventName === 'message_stop') {
      done = true
    }
  }

  return Object.freeze({ eventCount, toolName, partialJson, done })
}

function readAnthropicToolUseStartName(body: unknown): string | null {
  if (!isPlainObject(body) || body.type !== 'content_block_start' || !isPlainObject(body.content_block)) {
    return null
  }

  return body.content_block.type === 'tool_use' && typeof body.content_block.name === 'string' ? body.content_block.name : null
}

function readAnthropicInputJsonDelta(body: unknown): string | null {
  if (!isPlainObject(body) || body.type !== 'content_block_delta' || !isPlainObject(body.delta)) {
    return null
  }

  return body.delta.type === 'input_json_delta' && typeof body.delta.partial_json === 'string' ? body.delta.partial_json : null
}

function readAnthropicTextDelta(body: unknown): string | null {
  if (!isPlainObject(body) || body.type !== 'content_block_delta' || !isPlainObject(body.delta)) {
    return null
  }

  return body.delta.type === 'text_delta' && typeof body.delta.text === 'string' ? body.delta.text : null
}

function readRequiredEnvValue(env: Readonly<Record<string, string | undefined>>, name: 'BUYER_BASE_URL' | 'BUYER_API_KEY' | 'SMOKE_MODEL'): string {
  const value = (env[name] ?? '').trim()
  if (!value) {
    throw new Error(`${name} is required.`)
  }

  return value
}

function normalizeBuyerBaseUrl(rawBaseUrl: string): string {
  const parsedUrl = parseSafeHttpUrl(rawBaseUrl, 'BUYER_BASE_URL')
  const normalizedPathname = parsedUrl.pathname.replace(/\/+$/, '')
  if (!normalizedPathname) {
    throw new Error('BUYER_BASE_URL must include the API prefix, for example https://app.example.com/api/v1.')
  }
  parsedUrl.pathname = normalizedPathname

  return parsedUrl.toString().replace(/\/$/, '')
}

function normalizeCpaRouterBaseUrl(rawBaseUrl: string): string {
  const parsedUrl = parseSafeHttpUrl(rawBaseUrl, 'CPA_ROUTER_BASE_URL')
  if (parsedUrl.protocol === 'http:' && !isLocalhost(parsedUrl.hostname)) {
    throw new Error('CPA_ROUTER_BASE_URL must use HTTPS unless it targets localhost.')
  }
  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('CPA_ROUTER_BASE_URL must not include a path.')
  }
  parsedUrl.pathname = ''

  return parsedUrl.toString().replace(/\/$/, '')
}

function parseSafeHttpUrl(rawUrl: string, envName: 'BUYER_BASE_URL' | 'CPA_ROUTER_BASE_URL'): URL {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new Error(`${envName} must be a valid URL.`)
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error(`${envName} must use HTTP or HTTPS.`)
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error(`${envName} must not include credentials, query, or hash.`)
  }

  return parsedUrl
}

function assertSafeBearerToken(value: string, envName: string): void {
  if (value !== value.trim() || /[\r\n]/u.test(value)) {
    throw new Error(`${envName} is invalid.`)
  }
}

function isLocalhost(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()
  return normalizedHostname === 'localhost' || normalizedHostname === '127.0.0.1' || normalizedHostname === '[::1]' || normalizedHostname === '::1'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const env = readPublicGatewaySmokeEnv()
  const result = await runPublicGatewaySmoke({ env })
  process.stdout.write(`${serializePublicGatewaySmokeResult(result)}\n`)
}

if (process.argv[1]?.endsWith('public-gateway-smoke.ts')) {
  main().catch((error: unknown) => {
    const sensitiveValues = [process.env.BUYER_API_KEY ?? '']
    const safeError = sanitizePublicGatewaySmokeError(error, sensitiveValues)
    process.stderr.write(`${safeError.message}\n`)
    process.exit(1)
  })
}
