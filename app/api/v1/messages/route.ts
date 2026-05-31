import { randomUUID } from 'node:crypto'

import { NextRequest, NextResponse } from 'next/server'

import { POST as postChatCompletions } from '../chat/completions/route'
import {
  createAnthropicMessageResponseFromChatCompletion,
  createAnthropicMessageSseEventsFromOpenAiSse,
  createChatCompletionRequestFromAnthropicMessagesRequest,
  normalizeGatewayAnthropicMessagesRequest,
  type AnthropicMessagesSourceChatCompletion,
} from '@/modules/gateway/gateway-anthropic-messages-compat'

const MESSAGES_ROUTE_MAX_REQUEST_BODY_BYTES = 1_048_576
const BEARER_AUTH_CHALLENGE = 'Bearer realm="everyones-api"'

type ApiFailure = Readonly<{
  success: false
  data: null
  error: 'unauthorized' | 'invalid_request' | 'upstream_unavailable' | 'rate_limited' | 'insufficient_balance'
}>

const createFailureResponse = (status: number, error: ApiFailure['error']): NextResponse<ApiFailure> => {
  return NextResponse.json(
    Object.freeze({
      success: false,
      data: null,
      error,
    }),
    status === 401
      ? {
          status,
          headers: Object.freeze({
            'www-authenticate': BEARER_AUTH_CHALLENGE,
          }),
        }
      : { status },
  )
}

const parseBearerToken = (authorizationHeader: string | null): string | null => {
  if (authorizationHeader === null) {
    return null
  }

  const match = /^Bearer +(\S+)$/i.exec(authorizationHeader)
  if (!match) {
    return null
  }

  const token = match[1]
  return token && token.trim().length > 0 ? token : null
}

const parseAnthropicApiKey = (apiKeyHeader: string | null): string | null => {
  const apiKey = apiKeyHeader?.trim()
  if (!apiKey || /[\s,]/u.test(apiKey)) {
    return null
  }

  return apiKey
}

const readPresentedKey = (headers: Headers): string | null => {
  return parseBearerToken(headers.get('authorization')) ?? parseAnthropicApiKey(headers.get('x-api-key'))
}

const isSupportedJsonRequestContentType = (contentTypeHeader: string | null): boolean => {
  if (contentTypeHeader === null) {
    return false
  }

  const [mediaType] = contentTypeHeader.split(';', 1)
  return mediaType?.trim().toLowerCase() === 'application/json'
}

function hasAllowedBetaParam(request: NextRequest): boolean {
  const betaValues = new URL(request.url).searchParams.getAll('beta')
  return betaValues.length === 0 || (betaValues.length === 1 && betaValues[0] === 'true')
}

function isValidContentLengthHeader(contentLengthHeader: string | null): boolean {
  if (contentLengthHeader === null) {
    return true
  }

  if (!/^[0-9]+$/.test(contentLengthHeader)) {
    return false
  }

  const contentLength = Number.parseInt(contentLengthHeader, 10)
  if (!Number.isSafeInteger(contentLength)) {
    return false
  }

  return contentLength <= MESSAGES_ROUTE_MAX_REQUEST_BODY_BYTES
}

function createChatCompletionsRequest(
  request: NextRequest,
  rawBody: Readonly<Record<string, unknown>>,
  presentedKey: string | null = null,
): NextRequest {
  const body = JSON.stringify(rawBody)
  const headers = new Headers(request.headers)
  headers.set('content-type', 'application/json')
  headers.set('content-length', String(new TextEncoder().encode(body).length))
  headers.delete('x-api-key')
  if (presentedKey !== null) {
    headers.set('authorization', `Bearer ${presentedKey}`)
  }

  return new NextRequest(new URL('/api/v1/chat/completions', request.url), {
    method: 'POST',
    headers,
    body,
  })
}

function createAuthOnlyChatRequest(request: NextRequest): NextRequest {
  return createChatCompletionsRequest(
    request,
    Object.freeze({
      model: 'messages-auth-placeholder',
      messages: Object.freeze([Object.freeze({ role: 'user', content: 'auth placeholder' })]),
      stream: false,
    }),
  )
}

type ChatCompletionsPoster = (request: NextRequest) => Promise<NextResponse>

let chatCompletionsPosterForTests: ChatCompletionsPoster | null = null

function getChatCompletionsPoster(): ChatCompletionsPoster {
  return chatCompletionsPosterForTests ?? postChatCompletions
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isAnthropicMessagesSourceChatCompletion(value: unknown): value is AnthropicMessagesSourceChatCompletion {
  if (!isPlainObject(value) || value.object !== 'chat.completion') {
    return false
  }

  if (typeof value.model !== 'string') {
    return false
  }

  if (!Array.isArray(value.choices) || value.choices.length === 0) {
    return false
  }

  const choice = value.choices[0]
  if (!isPlainObject(choice)) {
    return false
  }

  if (!isPlainObject(choice.message) || choice.message.role !== 'assistant' || typeof choice.message.content !== 'string') {
    return false
  }

  if (!isPlainObject(value.usage)) {
    return false
  }

  return (
    typeof value.usage.prompt_tokens === 'number' &&
    typeof value.usage.completion_tokens === 'number' &&
    typeof value.usage.total_tokens === 'number'
  )
}

function createSanitizedDelegatedFailureResponse(status: number): NextResponse<ApiFailure> {
  if (status === 400) {
    return createFailureResponse(400, 'invalid_request')
  }

  if (status === 401) {
    return createFailureResponse(401, 'unauthorized')
  }

  if (status === 402) {
    return createFailureResponse(402, 'insufficient_balance')
  }

  if (status === 429) {
    return createFailureResponse(429, 'rate_limited')
  }

  return createFailureResponse(503, 'upstream_unavailable')
}

type ReadRequestBodyTextResult = Readonly<{ ok: true; text: string }> | Readonly<{ ok: false }>

async function readRequestBodyTextWithinLimit(request: NextRequest): Promise<ReadRequestBodyTextResult> {
  if (request.body === null) {
    return Object.freeze({ ok: true, text: '' })
  }

  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  let totalBytes = 0

  try {
    while (true) {
      const readResult = await reader.read()
      if (readResult.done) {
        break
      }

      totalBytes += readResult.value.byteLength
      if (totalBytes > MESSAGES_ROUTE_MAX_REQUEST_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        return Object.freeze({ ok: false })
      }

      chunks.push(decoder.decode(readResult.value, { stream: true }))
    }

    chunks.push(decoder.decode())
    return Object.freeze({ ok: true, text: chunks.join('') })
  } catch {
    return Object.freeze({ ok: false })
  }
}

async function readResponseBodyTextWithinLimit(response: Response): Promise<ReadRequestBodyTextResult> {
  if (response.body === null) {
    return Object.freeze({ ok: true, text: '' })
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  let totalBytes = 0

  try {
    while (true) {
      const readResult = await reader.read()
      if (readResult.done) {
        break
      }

      totalBytes += readResult.value.byteLength
      if (totalBytes > MESSAGES_ROUTE_MAX_REQUEST_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        return Object.freeze({ ok: false })
      }

      chunks.push(decoder.decode(readResult.value, { stream: true }))
    }

    chunks.push(decoder.decode())
    return Object.freeze({ ok: true, text: chunks.join('') })
  } catch {
    return Object.freeze({ ok: false })
  }
}

function assertTestEnvironment(): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('v1 messages test hooks are only available when NODE_ENV=test')
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const chatCompletionsPoster = getChatCompletionsPoster()

  if (!hasAllowedBetaParam(request)) {
    return createFailureResponse(400, 'invalid_request')
  }

  const presentedKey = readPresentedKey(request.headers)
  if (presentedKey === null) {
    return await chatCompletionsPoster(createAuthOnlyChatRequest(request))
  }

  if (!isSupportedJsonRequestContentType(request.headers.get('content-type'))) {
    return createFailureResponse(400, 'invalid_request')
  }

  if (!isValidContentLengthHeader(request.headers.get('content-length'))) {
    return createFailureResponse(400, 'invalid_request')
  }

  const requestBodyText = await readRequestBodyTextWithinLimit(request)
  if (!requestBodyText.ok) {
    return createFailureResponse(400, 'invalid_request')
  }

  let parsedBody: unknown

  try {
    parsedBody = JSON.parse(requestBodyText.text) as unknown
  } catch {
    return createFailureResponse(400, 'invalid_request')
  }

  const normalizedRequest = normalizeGatewayAnthropicMessagesRequest(parsedBody)
  if (!normalizedRequest.ok) {
    return createFailureResponse(400, 'invalid_request')
  }

  const chatCompletionsRequest = createChatCompletionsRequest(
    request,
    createChatCompletionRequestFromAnthropicMessagesRequest(normalizedRequest.value),
    presentedKey,
  )

  let chatCompletionsResponse: NextResponse
  try {
    chatCompletionsResponse = await chatCompletionsPoster(chatCompletionsRequest)
  } catch {
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (chatCompletionsResponse.status !== 200) {
    return createSanitizedDelegatedFailureResponse(chatCompletionsResponse.status)
  }

  if (normalizedRequest.value.stream) {
    const contentType = chatCompletionsResponse.headers.get('content-type')?.toLowerCase() ?? ''
    if (!contentType.startsWith('text/event-stream')) {
      return createFailureResponse(503, 'upstream_unavailable')
    }

    const openAiSseBody = await readResponseBodyTextWithinLimit(chatCompletionsResponse)
    if (!openAiSseBody.ok) {
      return createFailureResponse(503, 'upstream_unavailable')
    }

    let messagesSseEvents: readonly string[]
    try {
      messagesSseEvents = createAnthropicMessageSseEventsFromOpenAiSse(
        Object.freeze({
          id: `msg_${randomUUID()}`,
          model: normalizedRequest.value.model,
          openAiSseBody: openAiSseBody.text,
        }),
      )
    } catch {
      return createFailureResponse(503, 'upstream_unavailable')
    }

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const event of messagesSseEvents) {
          controller.enqueue(encoder.encode(event))
        }

        controller.close()
      },
    })

    return new NextResponse(stream, {
      status: 200,
      headers: Object.freeze({
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
      }),
    })
  }

  let chatCompletionsBody: unknown
  try {
    chatCompletionsBody = await chatCompletionsResponse.json()
  } catch {
    return createFailureResponse(503, 'upstream_unavailable')
  }

  if (!isAnthropicMessagesSourceChatCompletion(chatCompletionsBody)) {
    return createFailureResponse(503, 'upstream_unavailable')
  }

  const messagesBody = createAnthropicMessageResponseFromChatCompletion(
    Object.freeze({
      id: `msg_${randomUUID()}`,
      chatCompletion: chatCompletionsBody,
    }),
  )

  return NextResponse.json(messagesBody, { status: 200 })
}

export function setV1MessagesChatCompletionsPosterForTests(poster: ChatCompletionsPoster): void {
  assertTestEnvironment()
  chatCompletionsPosterForTests = poster
}

export function resetV1MessagesRouteStateForTests(): void {
  assertTestEnvironment()
  chatCompletionsPosterForTests = null
}
