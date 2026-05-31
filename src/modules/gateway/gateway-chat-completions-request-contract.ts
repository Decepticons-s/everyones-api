export const GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH = 120
export const GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES = 100
export const GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH = 64_000

const GATEWAY_CHAT_COMPLETIONS_ROLES = ['system', 'user', 'assistant'] as const
const GATEWAY_CHAT_COMPLETIONS_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze(['model', 'messages', 'stream'] as const)
const GATEWAY_CHAT_COMPLETIONS_SUPPORTED_MESSAGE_FIELDS = Object.freeze(['role', 'content'] as const)

type GatewayChatCompletionsMessageRole = (typeof GATEWAY_CHAT_COMPLETIONS_ROLES)[number]

export type GatewayChatCompletionsMessage = Readonly<{
  role: GatewayChatCompletionsMessageRole
  content: string
}>

export type GatewayChatCompletionsRequest = Readonly<{
  model: string
  messages: ReadonlyArray<GatewayChatCompletionsMessage>
  stream: boolean
}>

export const GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES = Object.freeze([
  'gateway_chat_completions_body_not_object',
  'gateway_chat_completions_unsupported_openai_tools_or_functions',
  'gateway_chat_completions_unsupported_response_format',
  'gateway_chat_completions_unsupported_top_level_field',
  'gateway_chat_completions_model_missing',
  'gateway_chat_completions_model_not_string',
  'gateway_chat_completions_model_blank',
  'gateway_chat_completions_model_too_long',
  'gateway_chat_completions_messages_missing',
  'gateway_chat_completions_messages_not_array',
  'gateway_chat_completions_messages_empty',
  'gateway_chat_completions_messages_too_many',
  'gateway_chat_completions_message_not_object',
  'gateway_chat_completions_message_role_invalid',
  'gateway_chat_completions_unsupported_multimodal_content',
  'gateway_chat_completions_unsupported_message_field',
  'gateway_chat_completions_message_content_not_string',
  'gateway_chat_completions_message_content_blank',
  'gateway_chat_completions_message_content_too_long',
  'gateway_chat_completions_stream_not_boolean',
] as const)

export type GatewayChatCompletionsParseErrorCode = (typeof GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES)[number]

export type GatewayChatCompletionsParseResult =
  | Readonly<{ ok: true; value: GatewayChatCompletionsRequest }>
  | Readonly<{ ok: false; errorCode: GatewayChatCompletionsParseErrorCode }>

export function normalizeGatewayChatCompletionsRequest(rawBody: unknown): GatewayChatCompletionsParseResult {
  if (!isPlainJsonObject(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_body_not_object' as const })
  }

  if (hasOwn(rawBody, 'tools') || hasOwn(rawBody, 'tool_choice') || hasOwn(rawBody, 'functions') || hasOwn(rawBody, 'function_call')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  if (hasOwn(rawBody, 'response_format')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_response_format' as const })
  }

  if (hasUnsupportedTopLevelField(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_top_level_field' as const })
  }

  if (!hasOwn(rawBody, 'model')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_model_missing' as const })
  }

  if (typeof rawBody.model !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_model_not_string' as const })
  }

  const normalizedModel = rawBody.model.trim()
  if (normalizedModel.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_model_blank' as const })
  }

  if (normalizedModel.length > GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_model_too_long' as const })
  }

  if (!hasOwn(rawBody, 'messages')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_messages_missing' as const })
  }

  if (!Array.isArray(rawBody.messages)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_messages_not_array' as const })
  }

  if (rawBody.messages.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_messages_empty' as const })
  }

  if (rawBody.messages.length > GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_messages_too_many' as const })
  }

  const normalizedMessages: GatewayChatCompletionsMessage[] = []

  for (const message of rawBody.messages) {
    if (!isPlainJsonObject(message)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_not_object' as const })
    }

    if (hasOwn(message, 'tool_calls') || hasOwn(message, 'function_call') || hasOwn(message, 'tool_call_id') || hasOwn(message, 'name')) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }

    if (!hasOwn(message, 'role') || !isGatewayChatCompletionsMessageRole(message.role)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_role_invalid' as const })
    }

    if (hasOwn(message, 'content') && (Array.isArray(message.content) || isPlainJsonObject(message.content))) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_multimodal_content' as const })
    }

    if (hasUnsupportedMessageField(message)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_message_field' as const })
    }

    if (!hasOwn(message, 'content') || typeof message.content !== 'string') {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_not_string' as const })
    }

    const normalizedContent = message.content.trim()
    if (normalizedContent.length === 0) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_blank' as const })
    }

    if (normalizedContent.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_too_long' as const })
    }

    normalizedMessages.push(
      Object.freeze({
        role: message.role,
        content: normalizedContent,
      }),
    )
  }

  const hasStream = hasOwn(rawBody, 'stream')
  if (hasStream && typeof rawBody.stream !== 'boolean') {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_stream_not_boolean' as const })
  }

  const normalizedStream = hasStream ? (rawBody.stream as boolean) : false

  const normalizedRequest = Object.freeze({
    model: normalizedModel,
    messages: Object.freeze(normalizedMessages),
    stream: normalizedStream,
  })

  return Object.freeze({ ok: true, value: normalizedRequest })
}

function hasUnsupportedTopLevelField(rawBody: Record<string, unknown>): boolean {
  return Object.keys(rawBody).some((key) => {
    return !GATEWAY_CHAT_COMPLETIONS_SUPPORTED_TOP_LEVEL_FIELDS.includes(
      key as (typeof GATEWAY_CHAT_COMPLETIONS_SUPPORTED_TOP_LEVEL_FIELDS)[number],
    )
  })
}

function hasUnsupportedMessageField(message: Record<string, unknown>): boolean {
  return Reflect.ownKeys(message).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_CHAT_COMPLETIONS_SUPPORTED_MESSAGE_FIELDS.includes(
      key as (typeof GATEWAY_CHAT_COMPLETIONS_SUPPORTED_MESSAGE_FIELDS)[number],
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

function isGatewayChatCompletionsMessageRole(value: unknown): value is GatewayChatCompletionsMessageRole {
  return typeof value === 'string' && GATEWAY_CHAT_COMPLETIONS_ROLES.includes(value as GatewayChatCompletionsMessageRole)
}
