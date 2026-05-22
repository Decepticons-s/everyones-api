import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  type GatewayChatCompletionsRequest,
} from '@/modules/gateway/gateway-chat-completions-request-contract'
const GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze(['model', 'input', 'stream'] as const)

export type GatewayResponsesRequest = Readonly<{
  model: string
  input: string
  stream: false
}>

export const GATEWAY_RESPONSES_PARSE_ERROR_CODES = Object.freeze([
  'gateway_responses_body_not_object',
  'gateway_responses_unsupported_top_level_field',
  'gateway_responses_model_missing',
  'gateway_responses_model_not_string',
  'gateway_responses_model_blank',
  'gateway_responses_model_too_long',
  'gateway_responses_input_missing',
  'gateway_responses_input_not_string',
  'gateway_responses_input_blank',
  'gateway_responses_input_too_long',
  'gateway_responses_stream_not_boolean',
  'gateway_responses_stream_unsupported',
] as const)

export type GatewayResponsesParseErrorCode = (typeof GATEWAY_RESPONSES_PARSE_ERROR_CODES)[number]

export type GatewayResponsesParseResult =
  | Readonly<{ ok: true; value: GatewayResponsesRequest }>
  | Readonly<{ ok: false; errorCode: GatewayResponsesParseErrorCode }>

export type OpenAiResponsesResponse = Readonly<{
  id: string
  object: 'response'
  created_at: number
  status: 'completed'
  model: string
  output: readonly [
    Readonly<{
      id: string
      type: 'message'
      status: 'completed'
      role: 'assistant'
      content: readonly [
        Readonly<{
          type: 'output_text'
          text: string
          annotations: readonly never[]
        }>,
      ]
    }>,
  ]
  output_text: string
  usage: Readonly<{
    input_tokens: number
    output_tokens: number
    total_tokens: number
  }>
}>

export type OpenAiResponsesSourceChatCompletion = Readonly<{
  created: number
  model: string
  choices: readonly Readonly<{
    message: Readonly<{
      role: 'assistant'
      content: string
    }>
  }>[]
  usage: Readonly<{
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }>
}>

export type CreateOpenAiResponsesResponseFromChatCompletionInput = Readonly<{
  id: string
  messageId: string
  chatCompletion: OpenAiResponsesSourceChatCompletion
}>

export function normalizeGatewayResponsesRequest(rawBody: unknown): GatewayResponsesParseResult {
  if (!isPlainJsonObject(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_body_not_object' as const })
  }

  if (hasUnsupportedTopLevelField(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_unsupported_top_level_field' as const })
  }

  if (!hasOwn(rawBody, 'model')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_model_missing' as const })
  }

  if (typeof rawBody.model !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_model_not_string' as const })
  }

  const normalizedModel = rawBody.model.trim()
  if (normalizedModel.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_model_blank' as const })
  }

  if (normalizedModel.length > GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_model_too_long' as const })
  }

  if (!hasOwn(rawBody, 'input')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_missing' as const })
  }

  if (typeof rawBody.input !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_not_string' as const })
  }

  const normalizedInput = rawBody.input.trim()
  if (normalizedInput.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_blank' as const })
  }

  if (normalizedInput.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_too_long' as const })
  }

  if (hasOwn(rawBody, 'stream')) {
    if (typeof rawBody.stream !== 'boolean') {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_stream_not_boolean' as const })
    }

    if (rawBody.stream) {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_stream_unsupported' as const })
    }
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      model: normalizedModel,
      input: normalizedInput,
      stream: false,
    }),
  })
}

export function createChatCompletionRequestFromResponsesRequest(
  request: GatewayResponsesRequest,
): GatewayChatCompletionsRequest {
  return Object.freeze({
    model: request.model,
    messages: Object.freeze([
      Object.freeze({
        role: 'user' as const,
        content: request.input,
      }),
    ]),
    stream: false,
  })
}

export function createOpenAiResponsesResponseFromChatCompletion(
  input: CreateOpenAiResponsesResponseFromChatCompletionInput,
): OpenAiResponsesResponse {
  const firstChoice = input.chatCompletion.choices[0]
  if (!firstChoice) {
    throw new Error('upstream_unavailable')
  }

  const outputText = firstChoice.message.content
  const outputContent: OpenAiResponsesResponse['output'][0]['content'] = Object.freeze([
    Object.freeze({
      type: 'output_text' as const,
      text: outputText,
      annotations: Object.freeze([]),
    }),
  ])
  const output: OpenAiResponsesResponse['output'] = Object.freeze([
    Object.freeze({
      id: input.messageId,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: outputContent,
    }),
  ])

  return Object.freeze({
    id: input.id,
    object: 'response',
    created_at: input.chatCompletion.created,
    status: 'completed',
    model: input.chatCompletion.model,
    output,
    output_text: outputText,
    usage: Object.freeze({
      input_tokens: input.chatCompletion.usage.prompt_tokens,
      output_tokens: input.chatCompletion.usage.completion_tokens,
      total_tokens: input.chatCompletion.usage.total_tokens,
    }),
  })
}

function hasUnsupportedTopLevelField(rawBody: Record<string, unknown>): boolean {
  return Reflect.ownKeys(rawBody).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS)[number],
    )
  })
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasOwn<T extends object>(value: T, key: PropertyKey): key is keyof T {
  return Object.prototype.hasOwnProperty.call(value, key)
}
