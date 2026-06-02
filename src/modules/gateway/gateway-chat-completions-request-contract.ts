export const GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH = 120
export const GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES = 100
export const GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH = 64_000
export const GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES = 128 * 1024
export const GATEWAY_CHAT_COMPLETIONS_MAX_SINGLE_TOOL_BYTES = 64 * 1024
export const GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH = 32_000

const GATEWAY_CHAT_COMPLETIONS_ROLES = ['system', 'user', 'assistant', 'tool'] as const
const GATEWAY_CHAT_COMPLETIONS_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze([
  'model',
  'messages',
  'stream',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
] as const)
const GATEWAY_CHAT_COMPLETIONS_SUPPORTED_MESSAGE_FIELDS = Object.freeze(['role', 'content', 'tool_calls', 'tool_call_id'] as const)
const GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CALL_ID_LENGTH = 256
const GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_NAME_LENGTH = 256

type GatewayChatCompletionsMessageRole = (typeof GATEWAY_CHAT_COMPLETIONS_ROLES)[number]
type NormalizedGatewayChatCompletionsMessageRole = Exclude<GatewayChatCompletionsMessageRole, 'tool'>

export type GatewayChatCompletionsJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly GatewayChatCompletionsJsonValue[]
  | Readonly<{ [key: string]: GatewayChatCompletionsJsonValue }>

export type GatewayChatCompletionsMessage = Readonly<{
  role: NormalizedGatewayChatCompletionsMessageRole
  content: string
}>

export type GatewayChatCompletionsToolConfig = Readonly<{
  tools?: readonly GatewayChatCompletionsJsonValue[]
  toolChoice?: GatewayChatCompletionsJsonValue
  parallelToolCalls?: boolean
}>

export type GatewayChatCompletionsRequest = Readonly<{
  model: string
  messages: ReadonlyArray<GatewayChatCompletionsMessage>
  stream: boolean
  toolConfig?: GatewayChatCompletionsToolConfig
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

  if (hasOwn(rawBody, 'functions') || hasOwn(rawBody, 'function_call')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  if (hasOwn(rawBody, 'response_format')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_response_format' as const })
  }

  if (hasUnsupportedTopLevelField(rawBody)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_top_level_field' as const })
  }

  if (hasOwn(rawBody, 'parallel_tool_calls') && typeof rawBody.parallel_tool_calls !== 'boolean') {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_top_level_field' as const })
  }

  const normalizedToolConfig = normalizeGatewayChatCompletionsToolConfig(rawBody)
  if (normalizedToolConfig.ok === false) {
    return Object.freeze({ ok: false, errorCode: normalizedToolConfig.errorCode })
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

    if (hasOwn(message, 'function_call') || hasOwn(message, 'name')) {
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

    const normalizedMessage = normalizeGatewayChatCompletionsMessage(message)
    if (!normalizedMessage.ok) {
      return Object.freeze({ ok: false, errorCode: normalizedMessage.errorCode })
    }

    normalizedMessages.push(normalizedMessage.value)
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
    ...(normalizedToolConfig.value ? { toolConfig: normalizedToolConfig.value } : {}),
  })

  return Object.freeze({ ok: true, value: normalizedRequest })
}

type NormalizedToolConfigResult =
  | Readonly<{ ok: true; value: GatewayChatCompletionsToolConfig | null }>
  | Readonly<{ ok: false; errorCode: GatewayChatCompletionsParseErrorCode }>

function normalizeGatewayChatCompletionsToolConfig(rawBody: Record<string, unknown>): NormalizedToolConfigResult {
  const hasTools = hasOwn(rawBody, 'tools')
  const hasToolChoice = hasOwn(rawBody, 'tool_choice')
  const hasParallelToolCalls = hasOwn(rawBody, 'parallel_tool_calls')
  if (!hasTools && !hasToolChoice && !hasParallelToolCalls) {
    return Object.freeze({ ok: true as const, value: null })
  }

  const toolConfig: {
    tools?: readonly GatewayChatCompletionsJsonValue[]
    toolChoice?: GatewayChatCompletionsJsonValue
    parallelToolCalls?: boolean
  } = {}

  if (hasTools) {
    if (!Array.isArray(rawBody.tools) || rawBody.tools.length === 0) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }

    if (!rawBody.tools.every(isSupportedFunctionTool)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }

    const tools = cloneJsonValue(rawBody.tools)
    if (!Array.isArray(tools)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }
    toolConfig.tools = Object.freeze(tools)
  }

  if (hasToolChoice) {
    if (!isSupportedToolChoice(rawBody.tool_choice)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }
    toolConfig.toolChoice = cloneJsonValue(rawBody.tool_choice)
  }

  if (hasParallelToolCalls) {
    toolConfig.parallelToolCalls = rawBody.parallel_tool_calls as boolean
  }

  if (getJsonByteLength(toolConfig) > GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  return Object.freeze({ ok: true as const, value: deepFreezeJsonObject(toolConfig) as GatewayChatCompletionsToolConfig })
}

function isSupportedFunctionTool(value: unknown): value is Record<string, unknown> {
  if (!isPlainJsonObject(value) || value.type !== 'function' || !isPlainJsonObject(value.function)) {
    return false
  }

  const toolFunction = value.function
  if (!isSafeToolName(toolFunction.name)) {
    return false
  }

  if (
    hasOwn(toolFunction, 'description') &&
    (typeof toolFunction.description !== 'string' || toolFunction.description.length > GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH)
  ) {
    return false
  }

  if (hasOwn(toolFunction, 'parameters') && !isJsonValue(toolFunction.parameters)) {
    return false
  }

  if (hasOwn(toolFunction, 'strict') && typeof toolFunction.strict !== 'boolean') {
    return false
  }

  return getJsonByteLength(value) <= GATEWAY_CHAT_COMPLETIONS_MAX_SINGLE_TOOL_BYTES
}

function isSupportedToolChoice(value: unknown): boolean {
  if (value === 'auto' || value === 'none' || value === 'required') {
    return true
  }

  if (!isPlainJsonObject(value) || value.type !== 'function' || !isPlainJsonObject(value.function)) {
    return false
  }

  return isSafeToolName(value.function.name) && getJsonByteLength(value) <= 2 * 1024
}

function isSafeToolName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value.trim()) && value === value.trim()
}

function isJsonValue(value: unknown): value is GatewayChatCompletionsJsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }

  if (typeof value === 'number') {
    return Number.isFinite(value)
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue)
  }

  if (!isPlainJsonObject(value)) {
    return false
  }

  return Object.entries(value).every(([key, entryValue]) => key.length > 0 && isJsonValue(entryValue))
}

function cloneJsonValue(value: unknown): GatewayChatCompletionsJsonValue {
  return JSON.parse(JSON.stringify(value)) as GatewayChatCompletionsJsonValue
}

function deepFreezeJsonObject(value: GatewayChatCompletionsJsonValue | { [key: string]: GatewayChatCompletionsJsonValue }): GatewayChatCompletionsJsonValue {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => deepFreezeJsonObject(entry)))
  }

  if (isPlainJsonObject(value)) {
    const frozenEntries = Object.fromEntries(
      Object.entries(value).map(([key, entryValue]) => [key, deepFreezeJsonObject(entryValue as GatewayChatCompletionsJsonValue)]),
    ) as { [key: string]: GatewayChatCompletionsJsonValue }
    return Object.freeze(frozenEntries)
  }

  return value as GatewayChatCompletionsJsonValue
}

function getJsonByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

type NormalizedMessageResult =
  | Readonly<{ ok: true; value: GatewayChatCompletionsMessage }>
  | Readonly<{ ok: false; errorCode: GatewayChatCompletionsParseErrorCode }>

function normalizeGatewayChatCompletionsMessage(message: Record<string, unknown>): NormalizedMessageResult {
  if (!isGatewayChatCompletionsMessageRole(message.role)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_role_invalid' as const })
  }

  if (message.role === 'tool') {
    return normalizeGatewayChatCompletionsToolMessage(message)
  }

  if (hasOwn(message, 'tool_call_id')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  const normalizedContent = normalizeOptionalStringContent(message.content)
  if (normalizedContent === null && !hasOwn(message, 'tool_calls')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_not_string' as const })
  }

  if (normalizedContent !== null && normalizedContent.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_too_long' as const })
  }

  const normalizedToolCalls = hasOwn(message, 'tool_calls') ? normalizeGatewayChatCompletionsToolCalls(message.role, message.tool_calls) : null
  if (normalizedToolCalls?.ok === false) {
    return Object.freeze({ ok: false, errorCode: normalizedToolCalls.errorCode })
  }

  const transcriptParts = [
    ...(normalizedContent !== null && normalizedContent.length > 0 ? [normalizedContent] : []),
    ...(normalizedToolCalls?.ok === true ? [normalizedToolCalls.value] : []),
  ]
  const normalizedTranscript = transcriptParts.join('\n\n').trim()

  if (normalizedTranscript.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_blank' as const })
  }

  if (normalizedTranscript.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_too_long' as const })
  }

  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      role: message.role,
      content: normalizedTranscript,
    }),
  })
}

function normalizeGatewayChatCompletionsToolMessage(message: Record<string, unknown>): NormalizedMessageResult {
  const toolCallId = normalizeToolTranscriptIdentifier(message.tool_call_id, GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CALL_ID_LENGTH)
  if (toolCallId === null) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  if (hasOwn(message, 'tool_calls')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  const normalizedContent = normalizeRequiredStringContent(message.content)
  if (normalizedContent === null) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_not_string' as const })
  }

  if (normalizedContent.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_blank' as const })
  }

  const transcript = `Tool result ${toolCallId}:\n${normalizedContent}`
  if (transcript.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_too_long' as const })
  }

  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      role: 'user' as const,
      content: transcript,
    }),
  })
}

type NormalizedToolCallsResult =
  | Readonly<{ ok: true; value: string }>
  | Readonly<{ ok: false; errorCode: GatewayChatCompletionsParseErrorCode }>

function normalizeGatewayChatCompletionsToolCalls(role: GatewayChatCompletionsMessageRole, rawToolCalls: unknown): NormalizedToolCallsResult {
  if (role !== 'assistant' || !Array.isArray(rawToolCalls) || rawToolCalls.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
  }

  const transcripts: string[] = []
  for (const rawToolCall of rawToolCalls) {
    if (!isPlainJsonObject(rawToolCall) || rawToolCall.type !== 'function' || !isPlainJsonObject(rawToolCall.function)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }

    const toolCallId = normalizeToolTranscriptIdentifier(rawToolCall.id, GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CALL_ID_LENGTH)
    const toolName = normalizeToolTranscriptIdentifier(rawToolCall.function.name, GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_NAME_LENGTH)
    const toolArguments = normalizeRequiredStringContent(rawToolCall.function.arguments)
    if (toolCallId === null || toolName === null || toolArguments === null || toolArguments.length === 0) {
      return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions' as const })
    }

    transcripts.push(`Tool call ${toolName} (${toolCallId}):\n${toolArguments}`)
  }

  const transcript = transcripts.join('\n\n')
  if (transcript.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_chat_completions_message_content_too_long' as const })
  }

  return Object.freeze({ ok: true as const, value: transcript })
}

function normalizeRequiredStringContent(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null
}

function normalizeOptionalStringContent(value: unknown): string | null {
  if (value === null || typeof value === 'undefined') {
    return null
  }

  return normalizeRequiredStringContent(value)
}

function normalizeToolTranscriptIdentifier(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalizedValue = value.trim()
  if (normalizedValue.length === 0 || normalizedValue.length > maxLength || /[\r\n]/.test(normalizedValue)) {
    return null
  }

  return normalizedValue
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
