import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES,
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  type GatewayChatCompletionsRequest,
} from '@/modules/gateway/gateway-chat-completions-request-contract'

const GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze(['model', 'messages', 'stream', 'system', 'max_tokens'] as const)
const GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_MESSAGE_FIELDS = Object.freeze(['role', 'content'] as const)
const GATEWAY_ANTHROPIC_MESSAGES_ROLES = Object.freeze(['user', 'assistant'] as const)
const GATEWAY_ANTHROPIC_MESSAGES_MAX_TOKENS_LIMIT = 200_000

type GatewayAnthropicMessagesRole = (typeof GATEWAY_ANTHROPIC_MESSAGES_ROLES)[number]

export type GatewayAnthropicMessagesMessage = Readonly<{
  role: GatewayAnthropicMessagesRole
  content: string
}>

export type GatewayAnthropicMessagesRequest = Readonly<{
  model: string
  system: string | null
  messages: readonly GatewayAnthropicMessagesMessage[]
  stream: false
}>

export const GATEWAY_ANTHROPIC_MESSAGES_PARSE_ERROR_CODES = Object.freeze([
  'gateway_anthropic_messages_body_not_object',
  'gateway_anthropic_messages_unsupported_top_level_field',
  'gateway_anthropic_messages_model_missing',
  'gateway_anthropic_messages_model_not_string',
  'gateway_anthropic_messages_model_blank',
  'gateway_anthropic_messages_model_too_long',
  'gateway_anthropic_messages_messages_missing',
  'gateway_anthropic_messages_messages_not_array',
  'gateway_anthropic_messages_messages_empty',
  'gateway_anthropic_messages_messages_too_many',
  'gateway_anthropic_messages_message_not_object',
  'gateway_anthropic_messages_message_role_invalid',
  'gateway_anthropic_messages_unsupported_content_shape',
  'gateway_anthropic_messages_unsupported_message_field',
  'gateway_anthropic_messages_message_content_not_string',
  'gateway_anthropic_messages_message_content_blank',
  'gateway_anthropic_messages_message_content_too_long',
  'gateway_anthropic_messages_stream_not_boolean',
  'gateway_anthropic_messages_stream_unsupported',
  'gateway_anthropic_messages_system_not_string',
  'gateway_anthropic_messages_system_blank',
  'gateway_anthropic_messages_system_too_long',
  'gateway_anthropic_messages_max_tokens_invalid',
] as const)

export type GatewayAnthropicMessagesParseErrorCode = (typeof GATEWAY_ANTHROPIC_MESSAGES_PARSE_ERROR_CODES)[number]

export type GatewayAnthropicMessagesParseResult =
  | Readonly<{ ok: true; value: GatewayAnthropicMessagesRequest }>
  | Readonly<{ ok: false; errorCode: GatewayAnthropicMessagesParseErrorCode }>

export type AnthropicMessagesResponse = Readonly<{
  id: string
  type: 'message'
  role: 'assistant'
  model: string
  content: readonly [
    Readonly<{
      type: 'text'
      text: string
    }>,
  ]
  stop_reason: 'end_turn'
  stop_sequence: null
  usage: Readonly<{
    input_tokens: number
    output_tokens: number
  }>
}>

export type AnthropicMessagesSourceChatCompletion = Readonly<{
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

export type CreateAnthropicMessageResponseFromChatCompletionInput = Readonly<{
  id: string
  chatCompletion: AnthropicMessagesSourceChatCompletion
}>

export function normalizeGatewayAnthropicMessagesRequest(rawBody: unknown): GatewayAnthropicMessagesParseResult {
  if (!isPlainJsonObject(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_body_not_object' as const })
  }

  if (hasUnsupportedTopLevelField(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_top_level_field' as const })
  }

  if (!hasOwn(rawBody, 'model')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_model_missing' as const })
  }

  if (typeof rawBody.model !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_model_not_string' as const })
  }

  const normalizedModel = rawBody.model.trim()
  if (normalizedModel.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_model_blank' as const })
  }

  if (normalizedModel.length > GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_model_too_long' as const })
  }

  const normalizedSystem = normalizeOptionalSystem(rawBody)
  if (!normalizedSystem.ok) {
    return Object.freeze({ ok: false, errorCode: normalizedSystem.errorCode })
  }

  if (hasOwn(rawBody, 'max_tokens') && !isValidMaxTokens(rawBody.max_tokens)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_max_tokens_invalid' as const })
  }

  if (!hasOwn(rawBody, 'messages')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_messages_missing' as const })
  }

  if (!Array.isArray(rawBody.messages)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_messages_not_array' as const })
  }

  if (rawBody.messages.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_messages_empty' as const })
  }

  if (rawBody.messages.length > GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_messages_too_many' as const })
  }

  const normalizedMessages: GatewayAnthropicMessagesMessage[] = []

  for (const message of rawBody.messages) {
    if (!isPlainJsonObject(message)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_not_object' as const })
    }

    if (!hasOwn(message, 'role') || !isGatewayAnthropicMessagesRole(message.role)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_role_invalid' as const })
    }

    if (hasOwn(message, 'content') && (Array.isArray(message.content) || isPlainJsonObject(message.content))) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_content_shape' as const })
    }

    if (hasUnsupportedMessageField(message)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_message_field' as const })
    }

    if (!hasOwn(message, 'content') || typeof message.content !== 'string') {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_not_string' as const })
    }

    const normalizedContent = message.content.trim()
    if (normalizedContent.length === 0) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_blank' as const })
    }

    if (normalizedContent.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_too_long' as const })
    }

    normalizedMessages.push(
      Object.freeze({
        role: message.role,
        content: normalizedContent,
      }),
    )
  }

  if (hasOwn(rawBody, 'stream')) {
    if (typeof rawBody.stream !== 'boolean') {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_stream_not_boolean' as const })
    }

    if (rawBody.stream) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_stream_unsupported' as const })
    }
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      model: normalizedModel,
      system: normalizedSystem.value,
      messages: Object.freeze(normalizedMessages),
      stream: false as const,
    }),
  })
}

export function createChatCompletionRequestFromAnthropicMessagesRequest(
  request: GatewayAnthropicMessagesRequest,
): GatewayChatCompletionsRequest {
  const messages: GatewayChatCompletionsRequest['messages'] = Object.freeze([
    ...(request.system === null ? [] : [Object.freeze({ role: 'system' as const, content: request.system })]),
    ...request.messages.map((message) =>
      Object.freeze({
        role: message.role,
        content: message.content,
      }),
    ),
  ])

  return Object.freeze({
    model: request.model,
    messages,
    stream: false,
  })
}

export function createAnthropicMessageResponseFromChatCompletion(
  input: CreateAnthropicMessageResponseFromChatCompletionInput,
): AnthropicMessagesResponse {
  const firstChoice = input.chatCompletion.choices[0]
  if (!firstChoice) {
    throw new Error('upstream_unavailable')
  }

  const content: AnthropicMessagesResponse['content'] = Object.freeze([
    Object.freeze({
      type: 'text' as const,
      text: firstChoice.message.content,
    }),
  ])

  return Object.freeze({
    id: input.id,
    type: 'message',
    role: 'assistant',
    model: input.chatCompletion.model,
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: Object.freeze({
      input_tokens: input.chatCompletion.usage.prompt_tokens,
      output_tokens: input.chatCompletion.usage.completion_tokens,
    }),
  })
}

function hasUnsupportedTopLevelField(rawBody: Record<string, unknown>): boolean {
  return Reflect.ownKeys(rawBody).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_TOP_LEVEL_FIELDS.includes(
      key as (typeof GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_TOP_LEVEL_FIELDS)[number],
    )
  })
}

function hasUnsupportedMessageField(message: Record<string, unknown>): boolean {
  return Reflect.ownKeys(message).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_MESSAGE_FIELDS.includes(
      key as (typeof GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_MESSAGE_FIELDS)[number],
    )
  })
}

type NormalizeOptionalSystemResult =
  | Readonly<{ ok: true; value: string | null }>
  | Readonly<{ ok: false; errorCode: 'gateway_anthropic_messages_system_not_string' | 'gateway_anthropic_messages_system_blank' | 'gateway_anthropic_messages_system_too_long' }>

function normalizeOptionalSystem(rawBody: Record<string, unknown>): NormalizeOptionalSystemResult {
  if (!hasOwn(rawBody, 'system')) {
    return Object.freeze({ ok: true, value: null })
  }

  if (typeof rawBody.system !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_system_not_string' as const })
  }

  const normalizedSystem = rawBody.system.trim()
  if (normalizedSystem.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_system_blank' as const })
  }

  if (normalizedSystem.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_system_too_long' as const })
  }

  return Object.freeze({ ok: true, value: normalizedSystem })
}

function isValidMaxTokens(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= GATEWAY_ANTHROPIC_MESSAGES_MAX_TOKENS_LIMIT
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

function isGatewayAnthropicMessagesRole(value: unknown): value is GatewayAnthropicMessagesRole {
  return typeof value === 'string' && GATEWAY_ANTHROPIC_MESSAGES_ROLES.includes(value as GatewayAnthropicMessagesRole)
}
