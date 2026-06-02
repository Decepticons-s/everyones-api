import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES,
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_SINGLE_TOOL_BYTES,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES,
  GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH,
  type GatewayChatCompletionsJsonValue,
  type GatewayChatCompletionsRequest,
  type GatewayChatCompletionsToolConfig,
} from '@/modules/gateway/gateway-chat-completions-request-contract'

const GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze([
  'model',
  'messages',
  'stream',
  'system',
  'max_tokens',
  'tools',
  'tool_choice',
  'metadata',
  'thinking',
  'context_management',
  'output_config',
  'temperature',
] as const)
const GATEWAY_ANTHROPIC_MESSAGES_SUPPORTED_MESSAGE_FIELDS = Object.freeze(['role', 'content'] as const)
const GATEWAY_ANTHROPIC_MESSAGES_ROLES = Object.freeze(['system', 'user', 'assistant'] as const)
const GATEWAY_ANTHROPIC_MESSAGES_MAX_TOKENS_LIMIT = 200_000
const GATEWAY_ANTHROPIC_MESSAGES_TOOL_USE_ID_MAX_LENGTH = 256
const GATEWAY_ANTHROPIC_MESSAGES_MAX_TOOL_NAME_LENGTH = 256

type GatewayAnthropicMessagesRole = (typeof GATEWAY_ANTHROPIC_MESSAGES_ROLES)[number]

export type GatewayAnthropicMessagesMessage = Readonly<{
  role: GatewayAnthropicMessagesRole
  content: string
}>

export type GatewayAnthropicMessagesRequest = Readonly<{
  model: string
  system: string | null
  messages: readonly GatewayAnthropicMessagesMessage[]
  stream: boolean
  toolConfig?: GatewayChatCompletionsToolConfig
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
  'gateway_anthropic_messages_tool_use_invalid',
  'gateway_anthropic_messages_tool_result_invalid',
  'gateway_anthropic_messages_tool_config_invalid',
  'gateway_anthropic_messages_stream_not_boolean',
  'gateway_anthropic_messages_system_not_string',
  'gateway_anthropic_messages_system_blank',
  'gateway_anthropic_messages_system_too_long',
  'gateway_anthropic_messages_max_tokens_invalid',
  'gateway_anthropic_messages_temperature_invalid',
] as const)

export type GatewayAnthropicMessagesParseErrorCode = (typeof GATEWAY_ANTHROPIC_MESSAGES_PARSE_ERROR_CODES)[number]

export type GatewayAnthropicMessagesParseResult =
  | Readonly<{ ok: true; value: GatewayAnthropicMessagesRequest }>
  | Readonly<{ ok: false; errorCode: GatewayAnthropicMessagesParseErrorCode }>

export type AnthropicMessagesTextBlock = Readonly<{
  type: 'text'
  text: string
}>

export type AnthropicMessagesToolUseBlock = Readonly<{
  type: 'tool_use'
  id: string
  name: string
  input: Readonly<Record<string, unknown>>
}>

export type AnthropicMessagesResponse = Readonly<{
  id: string
  type: 'message'
  role: 'assistant'
  model: string
  content: readonly (AnthropicMessagesTextBlock | AnthropicMessagesToolUseBlock)[]
  stop_reason: 'end_turn' | 'tool_use'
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
      content: string | null
      tool_calls?: readonly Readonly<{
        id: string
        type: 'function'
        function: Readonly<{
          name: string
          arguments: string
        }>
      }>[]
    }>
  }>[]
  usage: Readonly<{
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }>
}>

export type AnthropicMessagesSourceChatCompletionChunk = Readonly<{
  object: 'chat.completion.chunk'
  choices: readonly Readonly<{
    delta: Readonly<{
      role?: string
      content?: string
      tool_calls?: readonly Readonly<{
        index: number
        id?: string
        type?: 'function'
        function?: Readonly<{
          name?: string
          arguments?: string
        }>
      }>[]
    }>
    finish_reason: null | 'stop' | 'tool_calls'
  }>[]
}>

export type CreateAnthropicMessageResponseFromChatCompletionInput = Readonly<{
  id: string
  chatCompletion: AnthropicMessagesSourceChatCompletion
}>

export type CreateAnthropicMessageSseEventsFromOpenAiSseInput = Readonly<{
  id: string
  model: string
  openAiSseBody: string
}>

export type CreateAnthropicMessageSseStartEventsInput = Readonly<{
  id: string
  model: string
}>

export type ConvertOpenAiSseEventBlockToAnthropicMessageEventsResult = Readonly<{
  events: readonly string[]
  terminal: boolean
}>

export type AnthropicMessageSseConversionState = {
  nextContentBlockIndex: number
  activeTextBlockIndex: number | null
  activeToolBlockIndexes: Map<number, number>
  terminal: boolean
}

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

  if (hasOwn(rawBody, 'temperature') && !isValidTemperature(rawBody.temperature)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_temperature_invalid' as const })
  }

  const normalizedToolConfig = normalizeAnthropicToolConfig(rawBody)
  if (!normalizedToolConfig.ok) {
    return Object.freeze({ ok: false, errorCode: normalizedToolConfig.errorCode })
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

    if (hasUnsupportedMessageField(message)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_message_field' as const })
    }

    if (!hasOwn(message, 'content')) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_not_string' as const })
    }

    const normalizedContent = normalizeAnthropicMessageContent(message.role, message.content)
    if (!normalizedContent.ok) {
      return Object.freeze({ ok: false, errorCode: normalizedContent.errorCode })
    }

    normalizedMessages.push(
      Object.freeze({
        role: message.role,
        content: normalizedContent.value,
      }),
    )
  }

  let normalizedStream = false
  if (hasOwn(rawBody, 'stream')) {
    if (typeof rawBody.stream !== 'boolean') {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_stream_not_boolean' as const })
    }
    normalizedStream = rawBody.stream
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      model: normalizedModel,
      system: normalizedSystem.value,
      messages: Object.freeze(normalizedMessages),
      stream: normalizedStream,
      ...(normalizedToolConfig.value === null ? {} : { toolConfig: normalizedToolConfig.value }),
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
    stream: request.stream,
    ...(request.toolConfig?.tools ? { tools: request.toolConfig.tools } : {}),
    ...(typeof request.toolConfig?.toolChoice !== 'undefined' ? { tool_choice: request.toolConfig.toolChoice } : {}),
    ...(typeof request.toolConfig?.parallelToolCalls === 'boolean' ? { parallel_tool_calls: request.toolConfig.parallelToolCalls } : {}),
  })
}

export function createAnthropicMessageResponseFromChatCompletion(
  input: CreateAnthropicMessageResponseFromChatCompletionInput,
): AnthropicMessagesResponse {
  const firstChoice = input.chatCompletion.choices[0]
  if (!firstChoice) {
    throw new Error('upstream_unavailable')
  }

  const toolUseBlocks = readAnthropicToolUseBlocks(firstChoice.message.tool_calls)
  const contentBlocks: (AnthropicMessagesTextBlock | AnthropicMessagesToolUseBlock)[] = []
  if (typeof firstChoice.message.content === 'string' && firstChoice.message.content.length > 0) {
    contentBlocks.push(Object.freeze({ type: 'text' as const, text: firstChoice.message.content }))
  }
  contentBlocks.push(...toolUseBlocks)

  if (contentBlocks.length === 0) {
    throw new Error('upstream_unavailable')
  }

  return Object.freeze({
    id: input.id,
    type: 'message',
    role: 'assistant',
    model: input.chatCompletion.model,
    content: Object.freeze(contentBlocks),
    stop_reason: toolUseBlocks.length > 0 ? 'tool_use' as const : 'end_turn' as const,
    stop_sequence: null,
    usage: Object.freeze({
      input_tokens: input.chatCompletion.usage.prompt_tokens,
      output_tokens: input.chatCompletion.usage.completion_tokens,
    }),
  })
}

export function createAnthropicMessageSseEventsFromOpenAiSse(
  input: CreateAnthropicMessageSseEventsFromOpenAiSseInput,
): readonly string[] {
  const events: string[] = [...createAnthropicMessageSseStartEvents(input)]
  const state = createAnthropicMessageSseConversionState()
  let sawTerminal = false
  const normalizedBody = input.openAiSseBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const converted = convertOpenAiSseEventBlockToAnthropicMessageEvents(eventBlock, state)
    events.push(...converted.events)
    sawTerminal = sawTerminal || converted.terminal
  }

  if (!sawTerminal) {
    throw new Error('upstream_unavailable')
  }

  return Object.freeze(events)
}

export function createAnthropicMessageSseStartEvents(input: CreateAnthropicMessageSseStartEventsInput): readonly string[] {
  return Object.freeze([
    createSseEvent('message_start', Object.freeze({
      type: 'message_start' as const,
      message: Object.freeze({
        id: input.id,
        type: 'message' as const,
        role: 'assistant' as const,
        content: Object.freeze([]),
        model: input.model,
        stop_reason: null,
        stop_sequence: null,
        usage: Object.freeze({ input_tokens: 0, output_tokens: 0 }),
      }),
    })),
  ])
}

export function createAnthropicMessageSseConversionState(): AnthropicMessageSseConversionState {
  return {
    nextContentBlockIndex: 0,
    activeTextBlockIndex: null,
    activeToolBlockIndexes: new Map<number, number>(),
    terminal: false,
  }
}

export function convertOpenAiSseEventBlockToAnthropicMessageEvents(
  rawEventBlock: string,
  state: AnthropicMessageSseConversionState = createAnthropicMessageSseConversionState(),
): ConvertOpenAiSseEventBlockToAnthropicMessageEventsResult {
  if (state.terminal) {
    return Object.freeze({ events: Object.freeze([]), terminal: true })
  }

  const dataLines = rawEventBlock
    .replace(/\r\n/gu, '\n')
    .replace(/\r/gu, '\n')
    .split(/\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith('data:'))

  if (dataLines.length === 0) {
    return Object.freeze({ events: Object.freeze([]), terminal: false })
  }

  const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
  if (data === '[DONE]') {
    const events = finishAnthropicSseMessage(state, state.activeToolBlockIndexes.size > 0 ? 'tool_use' : 'end_turn')
    return Object.freeze({ events, terminal: true })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(data) as unknown
  } catch {
    throw new Error('upstream_unavailable')
  }

  if (!isOpenAiChatCompletionChunk(parsed)) {
    throw new Error('upstream_unavailable')
  }

  const firstChoice = parsed.choices[0]
  const events: string[] = []
  if (typeof firstChoice?.delta.content === 'string') {
    if (state.activeTextBlockIndex === null) {
      state.activeTextBlockIndex = state.nextContentBlockIndex
      state.nextContentBlockIndex += 1
      events.push(
        createSseEvent('content_block_start', Object.freeze({
          type: 'content_block_start' as const,
          index: state.activeTextBlockIndex,
          content_block: Object.freeze({ type: 'text' as const, text: '' }),
        })),
      )
    }
    events.push(
      createSseEvent('content_block_delta', Object.freeze({
        type: 'content_block_delta' as const,
        index: state.activeTextBlockIndex,
        delta: Object.freeze({ type: 'text_delta' as const, text: firstChoice.delta.content }),
      })),
    )
  }
  if (Array.isArray(firstChoice?.delta.tool_calls)) {
    events.push(...convertOpenAiToolCallDeltasToAnthropicSseEvents(state, firstChoice.delta.tool_calls))
  }

  if (firstChoice?.finish_reason === 'stop' || firstChoice?.finish_reason === 'tool_calls') {
    events.push(...finishAnthropicSseMessage(state, firstChoice.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn'))
  }

  return Object.freeze({
    events: Object.freeze(events),
    terminal: firstChoice?.finish_reason === 'stop' || firstChoice?.finish_reason === 'tool_calls',
  })
}

export function createAnthropicMessageSseStopEvents(stopReason: 'end_turn' | 'tool_use' = 'end_turn'): readonly string[] {
  return Object.freeze([
    createSseEvent('message_delta', Object.freeze({
      type: 'message_delta' as const,
      delta: Object.freeze({ stop_reason: stopReason, stop_sequence: null }),
      usage: Object.freeze({ output_tokens: 0 }),
    })),
    createSseEvent('message_stop', Object.freeze({ type: 'message_stop' as const })),
  ])
}

export function createAnthropicMessageSseErrorEvent(): string {
  return createSseEvent('error', Object.freeze({
    type: 'error' as const,
    error: Object.freeze({
      type: 'api_error' as const,
      message: 'upstream_unavailable',
    }),
  }))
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

type NormalizeAnthropicMessageContentResult =
  | Readonly<{ ok: true; value: string }>
  | Readonly<{
      ok: false
      errorCode:
        | 'gateway_anthropic_messages_unsupported_content_shape'
        | 'gateway_anthropic_messages_message_content_not_string'
        | 'gateway_anthropic_messages_message_content_blank'
        | 'gateway_anthropic_messages_message_content_too_long'
        | 'gateway_anthropic_messages_tool_use_invalid'
        | 'gateway_anthropic_messages_tool_result_invalid'
    }>

type NormalizeAnthropicToolConfigResult =
  | Readonly<{ ok: true; value: GatewayChatCompletionsToolConfig | null }>
  | Readonly<{ ok: false; errorCode: 'gateway_anthropic_messages_tool_config_invalid' }>

function normalizeAnthropicToolConfig(rawBody: Record<string, unknown>): NormalizeAnthropicToolConfigResult {
  const hasTools = hasOwn(rawBody, 'tools')
  const hasToolChoice = hasOwn(rawBody, 'tool_choice')
  if (!hasTools && !hasToolChoice) {
    return Object.freeze({ ok: true as const, value: null })
  }

  if (!hasTools || !Array.isArray(rawBody.tools)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_config_invalid' as const })
  }

  if (rawBody.tools.length === 0) {
    if (hasToolChoice) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_config_invalid' as const })
    }
    return Object.freeze({ ok: true as const, value: null })
  }

  const tools = rawBody.tools.map(normalizeAnthropicTool)
  if (tools.some((tool) => tool === null)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_config_invalid' as const })
  }

  const toolConfig: {
    tools: readonly GatewayChatCompletionsJsonValue[]
    toolChoice?: GatewayChatCompletionsJsonValue
  } = {
    tools: Object.freeze(tools as GatewayChatCompletionsJsonValue[]),
  }

  if (hasToolChoice) {
    const toolChoice = normalizeAnthropicToolChoice(rawBody.tool_choice)
    if (toolChoice === null) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_config_invalid' as const })
    }
    toolConfig.toolChoice = toolChoice
  }

  if (getJsonByteLength(toolConfig) > GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_config_invalid' as const })
  }

  return Object.freeze({ ok: true as const, value: deepFreezeJsonObject(toolConfig) as GatewayChatCompletionsToolConfig })
}

function normalizeAnthropicTool(value: unknown): GatewayChatCompletionsJsonValue | null {
  if (!isPlainJsonObject(value) || !isSafeToolName(value.name)) {
    return null
  }

  if (
    hasOwn(value, 'description') &&
    (typeof value.description !== 'string' || value.description.length > GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH)
  ) {
    return null
  }

  if (hasOwn(value, 'input_schema') && !isJsonValue(value.input_schema)) {
    return null
  }

  const normalizedTool = Object.freeze({
    type: 'function' as const,
    function: Object.freeze({
      name: value.name,
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
      parameters: cloneJsonValue(hasOwn(value, 'input_schema') ? value.input_schema : Object.freeze({ type: 'object' })),
    }),
  })

  return getJsonByteLength(normalizedTool) <= GATEWAY_CHAT_COMPLETIONS_MAX_SINGLE_TOOL_BYTES ? normalizedTool : null
}

function normalizeAnthropicToolChoice(value: unknown): GatewayChatCompletionsJsonValue | null {
  if (!isPlainJsonObject(value) || typeof value.type !== 'string') {
    return null
  }

  if (value.type === 'auto') {
    return 'auto'
  }
  if (value.type === 'any') {
    return 'required'
  }
  if (value.type === 'none') {
    return 'none'
  }
  if (value.type === 'tool' && isSafeToolName(value.name)) {
    return Object.freeze({ type: 'function' as const, function: Object.freeze({ name: value.name }) })
  }

  return null
}

function normalizeAnthropicMessageContent(role: GatewayAnthropicMessagesRole, content: unknown): NormalizeAnthropicMessageContentResult {
  if (typeof content === 'string') {
    return normalizeAnthropicTextContent(content)
  }

  if (!Array.isArray(content)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_not_string' as const })
  }

  const textBlocks: string[] = []
  for (const block of content) {
    if (!isPlainJsonObject(block)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_content_shape' as const })
    }

    if (block.type === 'text' && typeof block.text === 'string') {
      const text = block.text.trim()
      if (text.length > 0) {
        textBlocks.push(text)
      }
      continue
    }

    if (block.type === 'tool_use') {
      const normalizedToolUse = normalizeAnthropicToolUseContent(role, block)
      if (!normalizedToolUse.ok) {
        return normalizedToolUse
      }
      textBlocks.push(normalizedToolUse.value)
      continue
    }

    if (block.type === 'tool_result') {
      const normalizedToolResult = normalizeAnthropicToolResultContent(block)
      if (!normalizedToolResult.ok) {
        return normalizedToolResult
      }
      textBlocks.push(normalizedToolResult.value)
      continue
    }

    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_content_shape' as const })
  }

  return normalizeAnthropicTextContent(textBlocks.join('\n'))
}

function normalizeAnthropicToolUseContent(
  role: GatewayAnthropicMessagesRole,
  block: Record<string, unknown>,
): Readonly<{ ok: true; value: string }> | Exclude<NormalizeAnthropicMessageContentResult, { ok: true }> {
  if (role !== 'assistant') {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_use_invalid' as const })
  }

  const toolUseId = normalizeAnthropicToolUseId(block.id)
  if (toolUseId === null || !isSafeToolName(block.name) || !isPlainJsonObject(block.input)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_use_invalid' as const })
  }

  const text = `Tool call ${block.name} (${toolUseId}):\n${JSON.stringify(block.input)}`
  if (text.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_use_invalid' as const })
  }

  return Object.freeze({ ok: true, value: text })
}

function normalizeAnthropicToolResultContent(
  block: Record<string, unknown>,
): Readonly<{ ok: true; value: string }> | Exclude<NormalizeAnthropicMessageContentResult, { ok: true }> {
  const toolUseId = normalizeAnthropicToolUseId(block.tool_use_id)
  if (toolUseId === null || (hasOwn(block, 'is_error') && typeof block.is_error !== 'boolean')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_result_invalid' as const })
  }

  const normalizedContent = normalizeAnthropicToolResultText(block.content)
  if (normalizedContent === null) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_result_invalid' as const })
  }

  const label = block.is_error === true ? 'Tool error' : 'Tool result'
  const text = `${label} ${toolUseId}:\n${normalizedContent}`
  if (text.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_result_invalid' as const })
  }

  return Object.freeze({ ok: true, value: text })
}

function normalizeAnthropicToolResultText(content: unknown): string | null {
  if (typeof content === 'string') {
    const normalizedContent = content.trim()
    return normalizedContent.length > 0 ? normalizedContent : null
  }

  if (!Array.isArray(content)) {
    return null
  }

  const textParts: string[] = []
  for (const part of content) {
    if (!isPlainJsonObject(part) || part.type !== 'text' || typeof part.text !== 'string') {
      return null
    }

    const text = part.text.trim()
    if (text.length > 0) {
      textParts.push(text)
    }
  }

  const joinedText = textParts.join('\n')
  return joinedText.length > 0 ? joinedText : null
}

function normalizeAnthropicToolUseId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalizedValue = value.trim()
  if (normalizedValue.length === 0 || normalizedValue.length > GATEWAY_ANTHROPIC_MESSAGES_TOOL_USE_ID_MAX_LENGTH) {
    return null
  }

  return normalizedValue
}

function normalizeAnthropicTextContent(rawText: string): NormalizeAnthropicMessageContentResult {
  const normalizedContent = rawText.trim()
  if (normalizedContent.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_blank' as const })
  }

  if (normalizedContent.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_content_too_long' as const })
  }

  return Object.freeze({ ok: true, value: normalizedContent })
}

function normalizeOptionalSystem(rawBody: Record<string, unknown>): NormalizeOptionalSystemResult {
  if (!hasOwn(rawBody, 'system')) {
    return Object.freeze({ ok: true, value: null })
  }

  if (Array.isArray(rawBody.system)) {
    const textBlocks: string[] = []
    for (const block of rawBody.system) {
      if (!isPlainJsonObject(block) || block.type !== 'text' || typeof block.text !== 'string') {
        return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_system_not_string' as const })
      }

      const text = block.text.trim()
      if (text.length > 0) {
        textBlocks.push(text)
      }
    }

    return normalizeAnthropicSystemTextContent(textBlocks.join('\n'))
  }

  if (typeof rawBody.system !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_system_not_string' as const })
  }

  return normalizeAnthropicSystemTextContent(rawBody.system)
}

function normalizeAnthropicSystemTextContent(rawText: string): NormalizeOptionalSystemResult {
  const normalizedSystem = rawText.trim()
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

function isValidTemperature(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function readAnthropicToolUseBlocks(
  toolCalls: AnthropicMessagesSourceChatCompletion['choices'][number]['message']['tool_calls'] | undefined,
): readonly AnthropicMessagesToolUseBlock[] {
  if (!toolCalls || toolCalls.length === 0) {
    return Object.freeze([])
  }

  return Object.freeze(
    toolCalls.map((toolCall) =>
      Object.freeze({
        type: 'tool_use' as const,
        id: toolCall.id,
        name: toolCall.function.name,
        input: parseToolCallArguments(toolCall.function.arguments),
      }),
    ),
  )
}

function parseToolCallArguments(rawArguments: string): Readonly<Record<string, unknown>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawArguments) as unknown
  } catch {
    throw new Error('upstream_unavailable')
  }

  if (!isPlainJsonObject(parsed)) {
    throw new Error('upstream_unavailable')
  }

  return deepFreezeJsonObject(parsed as { [key: string]: GatewayChatCompletionsJsonValue }) as Readonly<Record<string, unknown>>
}

function convertOpenAiToolCallDeltasToAnthropicSseEvents(
  state: AnthropicMessageSseConversionState,
  toolCallDeltas: AnthropicMessagesSourceChatCompletionChunk['choices'][number]['delta']['tool_calls'],
): readonly string[] {
  const events: string[] = []
  for (const delta of toolCallDeltas ?? []) {
    const existingBlockIndex = state.activeToolBlockIndexes.get(delta.index)
    let blockIndex = existingBlockIndex
    if (blockIndex === undefined) {
      if (typeof delta.id !== 'string' || delta.type !== 'function' || typeof delta.function?.name !== 'string') {
        throw new Error('upstream_unavailable')
      }
      blockIndex = state.nextContentBlockIndex
      state.nextContentBlockIndex += 1
      state.activeToolBlockIndexes.set(delta.index, blockIndex)
      events.push(
        createSseEvent('content_block_start', Object.freeze({
          type: 'content_block_start' as const,
          index: blockIndex,
          content_block: Object.freeze({
            type: 'tool_use' as const,
            id: delta.id,
            name: delta.function.name,
            input: Object.freeze({}),
          }),
        })),
      )
    }

    if (typeof delta.function?.arguments === 'string' && delta.function.arguments.length > 0) {
      events.push(
        createSseEvent('content_block_delta', Object.freeze({
          type: 'content_block_delta' as const,
          index: blockIndex,
          delta: Object.freeze({ type: 'input_json_delta' as const, partial_json: delta.function.arguments }),
        })),
      )
    }
  }

  return Object.freeze(events)
}

function finishAnthropicSseMessage(state: AnthropicMessageSseConversionState, stopReason: 'end_turn' | 'tool_use'): readonly string[] {
  if (state.terminal) {
    return Object.freeze([])
  }

  const events: string[] = []
  if (state.activeTextBlockIndex !== null) {
    events.push(createSseEvent('content_block_stop', Object.freeze({ type: 'content_block_stop' as const, index: state.activeTextBlockIndex })))
    state.activeTextBlockIndex = null
  }

  for (const blockIndex of state.activeToolBlockIndexes.values()) {
    events.push(createSseEvent('content_block_stop', Object.freeze({ type: 'content_block_stop' as const, index: blockIndex })))
  }
  state.activeToolBlockIndexes.clear()
  events.push(...createAnthropicMessageSseStopEvents(stopReason))
  state.terminal = true

  return Object.freeze(events)
}

function isSafeToolName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value.trim()) && value === value.trim() && value.length <= GATEWAY_ANTHROPIC_MESSAGES_MAX_TOOL_NAME_LENGTH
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

function createSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`
}

function isOpenAiChatCompletionChunk(value: unknown): value is AnthropicMessagesSourceChatCompletionChunk {
  if (!isPlainJsonObject(value) || value.object !== 'chat.completion.chunk') {
    return false
  }

  if (!Array.isArray(value.choices) || value.choices.length === 0) {
    return false
  }

  const firstChoice = value.choices[0]
  if (!isPlainJsonObject(firstChoice) || !isPlainJsonObject(firstChoice.delta)) {
    return false
  }

  return firstChoice.finish_reason === null || firstChoice.finish_reason === 'stop' || firstChoice.finish_reason === 'tool_calls'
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
