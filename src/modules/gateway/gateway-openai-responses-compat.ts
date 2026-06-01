import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES,
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES,
  type GatewayChatCompletionsJsonValue,
  type GatewayChatCompletionsMessage,
  type GatewayChatCompletionsRequest,
  type GatewayChatCompletionsToolConfig,
} from '@/modules/gateway/gateway-chat-completions-request-contract'
const GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze([
  'model',
  'input',
  'stream',
  'instructions',
  'parallel_tool_calls',
  'tool_choice',
  'tools',
] as const)
const GATEWAY_RESPONSES_CODEX_TEXT_FALLBACK_FIELDS = Object.freeze([
  'client_metadata',
  'include',
  'prompt_cache_key',
  'reasoning',
  'store',
  'text',
] as const)
const GATEWAY_RESPONSES_SUPPORTED_INPUT_MESSAGE_FIELDS = Object.freeze(['type', 'role', 'content'] as const)
const GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_FIELDS = Object.freeze(['type', 'id', 'call_id', 'name', 'arguments', 'status'] as const)
const GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_OUTPUT_FIELDS = Object.freeze(['type', 'id', 'call_id', 'output', 'status'] as const)
const GATEWAY_RESPONSES_INPUT_ROLES = Object.freeze(['user', 'assistant', 'system', 'developer'] as const)
const GATEWAY_RESPONSES_INPUT_TEXT_TYPES = Object.freeze(['input_text', 'output_text'] as const)
const GATEWAY_RESPONSES_TOOL_CALL_IDENTIFIER_MAX_LENGTH = 256
const GATEWAY_RESPONSES_MAX_TOOL_DESCRIPTION_LENGTH = 2_048

export type GatewayResponsesRequest = Readonly<{
  model: string
  messages: ReadonlyArray<GatewayChatCompletionsMessage>
  stream: boolean
  toolConfig?: GatewayChatCompletionsToolConfig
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
  'gateway_responses_input_not_supported',
  'gateway_responses_input_blank',
  'gateway_responses_input_too_long',
  'gateway_responses_input_messages_empty',
  'gateway_responses_input_messages_too_many',
  'gateway_responses_input_message_not_object',
  'gateway_responses_input_message_unsupported_field',
  'gateway_responses_input_message_type_unsupported',
  'gateway_responses_input_message_role_invalid',
  'gateway_responses_input_message_content_missing',
  'gateway_responses_unsupported_input_content_type',
  'gateway_responses_input_message_content_blank',
  'gateway_responses_function_call_invalid',
  'gateway_responses_function_call_output_invalid',
  'gateway_responses_tool_config_invalid',
  'gateway_responses_instructions_not_string',
  'gateway_responses_instructions_blank',
  'gateway_responses_instructions_too_long',
  'gateway_responses_stream_not_boolean',
] as const)

export type GatewayResponsesParseErrorCode = (typeof GATEWAY_RESPONSES_PARSE_ERROR_CODES)[number]

export type GatewayResponsesParseResult =
  | Readonly<{ ok: true; value: GatewayResponsesRequest }>
  | Readonly<{ ok: false; errorCode: GatewayResponsesParseErrorCode }>

export type OpenAiResponsesMessageOutputItem = Readonly<{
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
}>

export type OpenAiResponsesFunctionCallOutputItem = Readonly<{
  id: string
  type: 'function_call'
  status: 'completed'
  call_id: string
  name: string
  arguments: string
}>

export type OpenAiResponsesOutputItem = OpenAiResponsesMessageOutputItem | OpenAiResponsesFunctionCallOutputItem

export type OpenAiResponsesResponse = Readonly<{
  id: string
  object: 'response'
  created_at: number
  status: 'completed'
  model: string
  output: readonly OpenAiResponsesOutputItem[]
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

export type OpenAiResponsesSourceChatCompletionChunk = Readonly<{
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

export type CreateOpenAiResponsesResponseFromChatCompletionInput = Readonly<{
  id: string
  messageId: string
  chatCompletion: OpenAiResponsesSourceChatCompletion
}>

export type CreateOpenAiResponsesSseEventsFromOpenAiSseInput = Readonly<{
  id: string
  messageId: string
  model: string
  createdAt: number
  openAiSseBody: string
}>

export type OpenAiResponsesSseMetadata = Readonly<{
  id: string
  messageId: string
  model: string
  createdAt: number
}>

export type OpenAiResponsesSseEventsResult = Readonly<{
  events: readonly string[]
  nextSequenceNumber: number
}>

export type ConvertOpenAiSseEventBlockToResponsesSseEventsInput = Readonly<{
  eventBlock: string
  messageId: string
  sequenceNumber: number
  state?: OpenAiResponsesSseConversionState
}>

export type ConvertOpenAiSseEventBlockToResponsesSseEventsResult = OpenAiResponsesSseEventsResult & Readonly<{
  outputTextDelta: string
  terminal: boolean
}>

export type CreateOpenAiResponsesSseStopEventsInput = OpenAiResponsesSseMetadata & Readonly<{
  outputText: string
  sequenceNumber: number
}>

type OpenAiResponsesSseToolCallState = {
  outputIndex: number
  itemId: string
  callId: string
  name: string
  arguments: string
}

export type OpenAiResponsesSseConversionState = {
  metadata: OpenAiResponsesSseMetadata
  nextOutputIndex: number
  textOutputIndex: number | null
  outputText: string
  activeToolCalls: Map<number, OpenAiResponsesSseToolCallState>
  completedOutputItems: OpenAiResponsesOutputItem[]
  terminal: boolean
}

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

  const normalizedInstructions = normalizeResponsesInstructions(rawBody)
  if (!normalizedInstructions.ok) {
    return Object.freeze({ ok: false, errorCode: normalizedInstructions.errorCode })
  }

  const normalizedToolConfig = normalizeResponsesToolConfig(rawBody)
  if (!normalizedToolConfig.ok) {
    return Object.freeze({ ok: false, errorCode: normalizedToolConfig.errorCode })
  }

  if (!hasOwn(rawBody, 'input')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_missing' as const })
  }

  const normalizedMessages = normalizeResponsesInputMessages(rawBody.input)
  if (!normalizedMessages.ok) {
    return Object.freeze({ ok: false, errorCode: normalizedMessages.errorCode })
  }

  const messages: GatewayChatCompletionsMessage[] = []
  if (normalizedInstructions.value !== null) {
    messages.push(Object.freeze({ role: 'system' as const, content: normalizedInstructions.value }))
  }
  messages.push(...normalizedMessages.value)

  if (messages.length > GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_messages_too_many' as const })
  }

  let normalizedStream = false
  if (hasOwn(rawBody, 'stream')) {
    if (typeof rawBody.stream !== 'boolean') {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_stream_not_boolean' as const })
    }
    normalizedStream = rawBody.stream
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      model: normalizedModel,
      messages: Object.freeze(messages),
      stream: normalizedStream,
      ...(normalizedToolConfig.value === null ? {} : { toolConfig: normalizedToolConfig.value }),
    }),
  })
}

export function createChatCompletionRequestFromResponsesRequest(
  request: GatewayResponsesRequest,
): GatewayChatCompletionsRequest {
  return Object.freeze({
    model: request.model,
    messages: request.messages,
    stream: request.stream,
    ...(request.toolConfig?.tools ? { tools: request.toolConfig.tools } : {}),
    ...(typeof request.toolConfig?.toolChoice !== 'undefined' ? { tool_choice: request.toolConfig.toolChoice } : {}),
    ...(typeof request.toolConfig?.parallelToolCalls === 'boolean' ? { parallel_tool_calls: request.toolConfig.parallelToolCalls } : {}),
  })
}

export function createOpenAiResponsesResponseFromChatCompletion(
  input: CreateOpenAiResponsesResponseFromChatCompletionInput,
): OpenAiResponsesResponse {
  const firstChoice = input.chatCompletion.choices[0]
  if (!firstChoice) {
    throw new Error('upstream_unavailable')
  }

  const outputItems: OpenAiResponsesOutputItem[] = []
  const outputText = typeof firstChoice.message.content === 'string' ? firstChoice.message.content : ''
  if (outputText.length > 0) {
    outputItems.push(createCompletedResponsesMessageOutputItem(input.messageId, outputText))
  }
  outputItems.push(...readResponsesFunctionCallOutputItems(firstChoice.message.tool_calls))

  if (outputItems.length === 0) {
    throw new Error('upstream_unavailable')
  }

  return Object.freeze({
    id: input.id,
    object: 'response',
    created_at: input.chatCompletion.created,
    status: 'completed',
    model: input.chatCompletion.model,
    output: Object.freeze(outputItems),
    output_text: outputText,
    usage: Object.freeze({
      input_tokens: input.chatCompletion.usage.prompt_tokens,
      output_tokens: input.chatCompletion.usage.completion_tokens,
      total_tokens: input.chatCompletion.usage.total_tokens,
    }),
  })
}

export function createOpenAiResponsesSseEventsFromOpenAiSse(
  input: CreateOpenAiResponsesSseEventsFromOpenAiSseInput,
): readonly string[] {
  const events: string[] = []
  const state = createOpenAiResponsesSseConversionState(input)
  const startEvents = createOpenAiResponsesSseStartEvents(input)
  events.push(...startEvents.events)

  let sequenceNumber = startEvents.nextSequenceNumber
  let sawTerminal = false
  const normalizedBody = input.openAiSseBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const converted = convertOpenAiSseEventBlockToResponsesSseEvents(
      Object.freeze({
        eventBlock,
        messageId: input.messageId,
        sequenceNumber,
        state,
      }),
    )
    events.push(...converted.events)
    sequenceNumber = converted.nextSequenceNumber
    if (state.outputText.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
      throw new Error('upstream_unavailable')
    }
    sawTerminal = sawTerminal || converted.terminal
  }

  if (!sawTerminal) {
    throw new Error('upstream_unavailable')
  }

  return Object.freeze(events)
}

export function createOpenAiResponsesSseStartEvents(input: OpenAiResponsesSseMetadata): OpenAiResponsesSseEventsResult {
  const events: string[] = []
  let sequenceNumber = 1
  const pushEvent = (type: string, fields: Readonly<Record<string, unknown>>): void => {
    events.push(createResponsesSseEvent(type, Object.freeze({ ...fields, sequence_number: sequenceNumber })))
    sequenceNumber += 1
  }

  pushEvent(
    'response.created',
    Object.freeze({
      response: Object.freeze({
        id: input.id,
        object: 'response' as const,
        created_at: input.createdAt,
        status: 'in_progress' as const,
        model: input.model,
        output: Object.freeze([]),
      }),
    }),
  )

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber: sequenceNumber })
}

export function createOpenAiResponsesSseConversionState(input: OpenAiResponsesSseMetadata): OpenAiResponsesSseConversionState {
  return {
    metadata: input,
    nextOutputIndex: 0,
    textOutputIndex: null,
    outputText: '',
    activeToolCalls: new Map<number, OpenAiResponsesSseToolCallState>(),
    completedOutputItems: [],
    terminal: false,
  }
}

export function convertOpenAiSseEventBlockToResponsesSseEvents(
  input: ConvertOpenAiSseEventBlockToResponsesSseEventsInput,
): ConvertOpenAiSseEventBlockToResponsesSseEventsResult {
  const state = input.state ?? createOpenAiResponsesSseConversionState(Object.freeze({
    id: 'resp_compat',
    messageId: input.messageId,
    model: 'unknown',
    createdAt: 0,
  }))
  if (state.terminal) {
    return Object.freeze({
      events: Object.freeze([]),
      nextSequenceNumber: input.sequenceNumber,
      outputTextDelta: '',
      terminal: true,
    })
  }

  const dataLines = input.eventBlock
    .replace(/\r\n/gu, '\n')
    .replace(/\r/gu, '\n')
    .split(/\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith('data:'))

  if (dataLines.length === 0) {
    return Object.freeze({
      events: Object.freeze([]),
      nextSequenceNumber: input.sequenceNumber,
      outputTextDelta: '',
      terminal: false,
    })
  }

  const data = dataLines.map((line) => line.slice('data:'.length).trimStart()).join('\n')
  if (data === '[DONE]') {
    const finished = finishOpenAiResponsesSseMessage(state, input.sequenceNumber)
    return Object.freeze({
      events: finished.events,
      nextSequenceNumber: finished.nextSequenceNumber,
      outputTextDelta: '',
      terminal: true,
    })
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
  const delta = typeof firstChoice?.delta.content === 'string' ? firstChoice.delta.content : ''
  const events: string[] = []
  let nextSequenceNumber = input.sequenceNumber
  if (delta.length > 0) {
    const textStart = ensureResponsesTextOutputStarted(state, nextSequenceNumber)
    events.push(...textStart.events)
    nextSequenceNumber = textStart.nextSequenceNumber
    events.push(createResponsesSseEvent(
      'response.output_text.delta',
      Object.freeze({
        item_id: state.metadata.messageId,
        output_index: state.textOutputIndex,
        content_index: 0,
        delta,
        sequence_number: nextSequenceNumber,
      }),
    ))
    nextSequenceNumber += 1
    state.outputText += delta
  }

  if (Array.isArray(firstChoice?.delta.tool_calls)) {
    const toolEvents = convertOpenAiToolCallDeltasToResponsesSseEvents(state, firstChoice.delta.tool_calls, nextSequenceNumber)
    events.push(...toolEvents.events)
    nextSequenceNumber = toolEvents.nextSequenceNumber
  }

  if (firstChoice?.finish_reason === 'stop' || firstChoice?.finish_reason === 'tool_calls') {
    const finished = finishOpenAiResponsesSseMessage(state, nextSequenceNumber)
    events.push(...finished.events)
    nextSequenceNumber = finished.nextSequenceNumber
  }

  return Object.freeze({
    events: Object.freeze(events),
    nextSequenceNumber,
    outputTextDelta: delta,
    terminal: firstChoice?.finish_reason === 'stop' || firstChoice?.finish_reason === 'tool_calls',
  })
}

export function createOpenAiResponsesSseStopEvents(input: CreateOpenAiResponsesSseStopEventsInput): OpenAiResponsesSseEventsResult {
  const outputContent = Object.freeze({
    type: 'output_text' as const,
    text: input.outputText,
    annotations: Object.freeze([]),
  })
  const completedOutputItem = Object.freeze({
    id: input.messageId,
    type: 'message' as const,
    status: 'completed' as const,
    role: 'assistant' as const,
    content: Object.freeze([outputContent]),
  })

  const events: string[] = []
  let sequenceNumber = input.sequenceNumber
  const pushEvent = (type: string, fields: Readonly<Record<string, unknown>>): void => {
    events.push(
      createResponsesSseEvent(
        type,
        Object.freeze({
          ...fields,
          sequence_number: sequenceNumber,
        }),
      ),
    )
    sequenceNumber += 1
  }

  pushEvent(
    'response.output_text.done',
    Object.freeze({
      item_id: input.messageId,
      output_index: 0,
      content_index: 0,
      text: input.outputText,
    }),
  )
  pushEvent(
    'response.content_part.done',
    Object.freeze({
      item_id: input.messageId,
      output_index: 0,
      content_index: 0,
      part: outputContent,
    }),
  )
  pushEvent(
    'response.output_item.done',
    Object.freeze({
      output_index: 0,
      item: completedOutputItem,
    }),
  )
  pushEvent(
    'response.completed',
    Object.freeze({
      response: Object.freeze({
        id: input.id,
        object: 'response' as const,
        created_at: input.createdAt,
        status: 'completed' as const,
        model: input.model,
        output: Object.freeze([completedOutputItem]),
        output_text: input.outputText,
        usage: Object.freeze({
          input_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
        }),
      }),
    }),
  )

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber: sequenceNumber })
}

function ensureResponsesTextOutputStarted(state: OpenAiResponsesSseConversionState, sequenceNumber: number): OpenAiResponsesSseEventsResult {
  if (state.textOutputIndex !== null) {
    return Object.freeze({ events: Object.freeze([]), nextSequenceNumber: sequenceNumber })
  }

  const outputIndex = state.nextOutputIndex
  state.nextOutputIndex += 1
  state.textOutputIndex = outputIndex

  const events = [
    createResponsesSseEvent('response.output_item.added', Object.freeze({
      output_index: outputIndex,
      item: Object.freeze({
        id: state.metadata.messageId,
        type: 'message' as const,
        status: 'in_progress' as const,
        role: 'assistant' as const,
        content: Object.freeze([]),
      }),
      sequence_number: sequenceNumber,
    })),
    createResponsesSseEvent('response.content_part.added', Object.freeze({
      item_id: state.metadata.messageId,
      output_index: outputIndex,
      content_index: 0,
      part: Object.freeze({
        type: 'output_text' as const,
        text: '',
        annotations: Object.freeze([]),
      }),
      sequence_number: sequenceNumber + 1,
    })),
  ]

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber: sequenceNumber + events.length })
}

function convertOpenAiToolCallDeltasToResponsesSseEvents(
  state: OpenAiResponsesSseConversionState,
  toolCallDeltas: OpenAiResponsesSourceChatCompletionChunk['choices'][number]['delta']['tool_calls'],
  sequenceNumber: number,
): OpenAiResponsesSseEventsResult {
  const events: string[] = []
  let nextSequenceNumber = sequenceNumber

  for (const delta of toolCallDeltas ?? []) {
    const existingToolCall = state.activeToolCalls.get(delta.index)
    let toolCall = existingToolCall
    if (toolCall === undefined) {
      if (typeof delta.id !== 'string' || delta.type !== 'function' || typeof delta.function?.name !== 'string') {
        throw new Error('upstream_unavailable')
      }

      toolCall = {
        outputIndex: state.nextOutputIndex,
        itemId: toResponsesFunctionCallItemId(delta.id),
        callId: delta.id,
        name: delta.function.name,
        arguments: '',
      }
      state.nextOutputIndex += 1
      state.activeToolCalls.set(delta.index, toolCall)
      events.push(createResponsesSseEvent('response.output_item.added', Object.freeze({
        output_index: toolCall.outputIndex,
        item: Object.freeze({
          id: toolCall.itemId,
          type: 'function_call' as const,
          status: 'in_progress' as const,
          call_id: toolCall.callId,
          name: toolCall.name,
          arguments: '',
        }),
        sequence_number: nextSequenceNumber,
      })))
      nextSequenceNumber += 1
    }

    const argumentsDelta = delta.function?.arguments
    if (typeof argumentsDelta === 'string' && argumentsDelta.length > 0) {
      toolCall.arguments += argumentsDelta
      if (toolCall.arguments.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
        throw new Error('upstream_unavailable')
      }
      events.push(createResponsesSseEvent('response.function_call_arguments.delta', Object.freeze({
        item_id: toolCall.itemId,
        output_index: toolCall.outputIndex,
        delta: argumentsDelta,
        sequence_number: nextSequenceNumber,
      })))
      nextSequenceNumber += 1
    }
  }

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber })
}

function finishOpenAiResponsesSseMessage(state: OpenAiResponsesSseConversionState, sequenceNumber: number): OpenAiResponsesSseEventsResult {
  if (state.terminal) {
    return Object.freeze({ events: Object.freeze([]), nextSequenceNumber: sequenceNumber })
  }

  const events: string[] = []
  let nextSequenceNumber = sequenceNumber
  if (state.textOutputIndex !== null) {
    const outputContent = Object.freeze({
      type: 'output_text' as const,
      text: state.outputText,
      annotations: Object.freeze([]),
    })
    const outputItem = createCompletedResponsesMessageOutputItem(state.metadata.messageId, state.outputText)
    events.push(createResponsesSseEvent('response.output_text.done', Object.freeze({
      item_id: state.metadata.messageId,
      output_index: state.textOutputIndex,
      content_index: 0,
      text: state.outputText,
      sequence_number: nextSequenceNumber,
    })))
    nextSequenceNumber += 1
    events.push(createResponsesSseEvent('response.content_part.done', Object.freeze({
      item_id: state.metadata.messageId,
      output_index: state.textOutputIndex,
      content_index: 0,
      part: outputContent,
      sequence_number: nextSequenceNumber,
    })))
    nextSequenceNumber += 1
    events.push(createResponsesSseEvent('response.output_item.done', Object.freeze({
      output_index: state.textOutputIndex,
      item: outputItem,
      sequence_number: nextSequenceNumber,
    })))
    nextSequenceNumber += 1
    state.completedOutputItems.push(outputItem)
    state.textOutputIndex = null
  }

  for (const toolCall of state.activeToolCalls.values()) {
    const outputItem = createResponsesFunctionCallOutputItem(toolCall)
    events.push(createResponsesSseEvent('response.function_call_arguments.done', Object.freeze({
      item_id: toolCall.itemId,
      output_index: toolCall.outputIndex,
      arguments: toolCall.arguments,
      sequence_number: nextSequenceNumber,
    })))
    nextSequenceNumber += 1
    events.push(createResponsesSseEvent('response.output_item.done', Object.freeze({
      output_index: toolCall.outputIndex,
      item: outputItem,
      sequence_number: nextSequenceNumber,
    })))
    nextSequenceNumber += 1
    state.completedOutputItems.push(outputItem)
  }
  state.activeToolCalls.clear()

  events.push(createResponsesSseEvent('response.completed', Object.freeze({
    response: Object.freeze({
      id: state.metadata.id,
      object: 'response' as const,
      created_at: state.metadata.createdAt,
      status: 'completed' as const,
      model: state.metadata.model,
      output: Object.freeze([...state.completedOutputItems]),
      output_text: state.outputText,
      usage: Object.freeze({
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
      }),
    }),
    sequence_number: nextSequenceNumber,
  })))
  nextSequenceNumber += 1
  state.terminal = true

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber })
}

export function createOpenAiResponsesSseErrorEvent(sequenceNumber: number): string {
  return createResponsesSseEvent(
    'error',
    Object.freeze({
      error: Object.freeze({
        type: 'api_error' as const,
        message: 'upstream_unavailable',
      }),
      sequence_number: sequenceNumber,
    }),
  )
}

type NormalizeResponsesInstructionsResult =
  | Readonly<{ ok: true; value: string | null }>
  | Readonly<{ ok: false; errorCode: 'gateway_responses_instructions_not_string' | 'gateway_responses_instructions_blank' | 'gateway_responses_instructions_too_long' }>

type NormalizeResponsesInputMessagesResult =
  | Readonly<{ ok: true; value: ReadonlyArray<GatewayChatCompletionsMessage> }>
  | Readonly<{
      ok: false
      errorCode:
        | 'gateway_responses_input_not_string'
        | 'gateway_responses_input_blank'
        | 'gateway_responses_input_too_long'
        | 'gateway_responses_input_messages_empty'
        | 'gateway_responses_input_messages_too_many'
        | 'gateway_responses_input_message_not_object'
        | 'gateway_responses_input_message_unsupported_field'
        | 'gateway_responses_input_message_type_unsupported'
        | 'gateway_responses_input_message_role_invalid'
        | 'gateway_responses_input_message_content_missing'
        | 'gateway_responses_unsupported_input_content_type'
        | 'gateway_responses_input_message_content_blank'
        | 'gateway_responses_function_call_invalid'
        | 'gateway_responses_function_call_output_invalid'
    }>

type NormalizeResponsesInputTextResult =
  | Readonly<{ ok: true; value: string }>
  | Readonly<{
      ok: false
      errorCode:
        | 'gateway_responses_input_not_string'
        | 'gateway_responses_input_blank'
        | 'gateway_responses_input_too_long'
        | 'gateway_responses_input_message_content_missing'
        | 'gateway_responses_unsupported_input_content_type'
        | 'gateway_responses_input_message_content_blank'
    }>

type NormalizeResponsesToolConfigResult =
  | Readonly<{ ok: true; value: GatewayChatCompletionsToolConfig | null }>
  | Readonly<{ ok: false; errorCode: 'gateway_responses_tool_config_invalid' }>

function createCompletedResponsesMessageOutputItem(messageId: string, outputText: string): OpenAiResponsesMessageOutputItem {
  return Object.freeze({
    id: messageId,
    type: 'message' as const,
    status: 'completed' as const,
    role: 'assistant' as const,
    content: Object.freeze([
      Object.freeze({
        type: 'output_text' as const,
        text: outputText,
        annotations: Object.freeze([]),
      }),
    ] as const),
  })
}

function readResponsesFunctionCallOutputItems(
  toolCalls: OpenAiResponsesSourceChatCompletion['choices'][number]['message']['tool_calls'] | undefined,
): readonly OpenAiResponsesFunctionCallOutputItem[] {
  if (!toolCalls || toolCalls.length === 0) {
    return Object.freeze([])
  }

  return Object.freeze(
    toolCalls.map((toolCall) =>
      Object.freeze({
        id: toResponsesFunctionCallItemId(toolCall.id),
        type: 'function_call' as const,
        status: 'completed' as const,
        call_id: toolCall.id,
        name: toolCall.function.name,
        arguments: toolCall.function.arguments,
      }),
    ),
  )
}

function createResponsesFunctionCallOutputItem(toolCall: OpenAiResponsesSseToolCallState): OpenAiResponsesFunctionCallOutputItem {
  return Object.freeze({
    id: toolCall.itemId,
    type: 'function_call' as const,
    status: 'completed' as const,
    call_id: toolCall.callId,
    name: toolCall.name,
    arguments: toolCall.arguments,
  })
}

function toResponsesFunctionCallItemId(callId: string): string {
  const safeSuffix = callId.replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 96)
  return `fc_${safeSuffix || 'call'}`
}

function normalizeResponsesToolConfig(rawBody: Record<string, unknown>): NormalizeResponsesToolConfigResult {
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
    if (!Array.isArray(rawBody.tools)) {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
    }

    if (rawBody.tools.length > 0) {
      const tools: GatewayChatCompletionsJsonValue[] = []
      for (const rawTool of rawBody.tools) {
        if (!isPlainJsonObject(rawTool)) {
          return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
        }

        if (rawTool.type !== 'function') {
          continue
        }

        const normalizedTool = normalizeResponsesFunctionTool(rawTool)
        if (normalizedTool === null) {
          return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
        }
        tools.push(normalizedTool)
      }

      if (tools.length > 0) {
        toolConfig.tools = Object.freeze(tools)
      }
    }
  } else if (hasToolChoice || hasParallelToolCalls) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
  }

  if (hasToolChoice) {
    const toolChoice = normalizeResponsesToolChoice(rawBody.tool_choice)
    if (toolChoice === null) {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
    }
    if (toolConfig.tools) {
      toolConfig.toolChoice = toolChoice
    } else if (toolChoice !== 'auto' && toolChoice !== 'none') {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
    }
  }

  if (hasParallelToolCalls) {
    if (typeof rawBody.parallel_tool_calls !== 'boolean') {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
    }
    if (toolConfig.tools) {
      toolConfig.parallelToolCalls = rawBody.parallel_tool_calls
    }
  }

  if (!toolConfig.tools) {
    return Object.freeze({ ok: true as const, value: null })
  }

  if (getJsonByteLength(toolConfig) > GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_CONFIG_BYTES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' as const })
  }

  return Object.freeze({ ok: true as const, value: deepFreezeJsonObject(toolConfig) as GatewayChatCompletionsToolConfig })
}

function normalizeResponsesFunctionTool(value: Record<string, unknown>): GatewayChatCompletionsJsonValue | null {
  if (value.type !== 'function' || !isSafeToolName(value.name)) {
    return null
  }

  if (hasOwn(value, 'description') && (typeof value.description !== 'string' || value.description.length > GATEWAY_RESPONSES_MAX_TOOL_DESCRIPTION_LENGTH)) {
    return null
  }

  if (hasOwn(value, 'parameters') && !isJsonValue(value.parameters)) {
    return null
  }

  if (hasOwn(value, 'strict') && typeof value.strict !== 'boolean') {
    return null
  }

  return Object.freeze({
    type: 'function' as const,
    function: Object.freeze({
      name: value.name,
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
      parameters: cloneJsonValue(hasOwn(value, 'parameters') ? value.parameters : Object.freeze({ type: 'object' })),
      ...(typeof value.strict === 'boolean' ? { strict: value.strict } : {}),
    }),
  })
}

function normalizeResponsesToolChoice(value: unknown): GatewayChatCompletionsJsonValue | null {
  if (value === 'auto' || value === 'none' || value === 'required') {
    return value
  }

  if (!isPlainJsonObject(value) || value.type !== 'function' || !isSafeToolName(value.name)) {
    return null
  }

  return Object.freeze({ type: 'function' as const, function: Object.freeze({ name: value.name }) })
}

function normalizeResponsesInstructions(rawBody: Record<string, unknown>): NormalizeResponsesInstructionsResult {
  if (!hasOwn(rawBody, 'instructions')) {
    return Object.freeze({ ok: true, value: null })
  }

  if (typeof rawBody.instructions !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_instructions_not_string' as const })
  }

  const instructions = rawBody.instructions.trim()
  if (instructions.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_instructions_blank' as const })
  }

  if (instructions.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_instructions_too_long' as const })
  }

  return Object.freeze({ ok: true, value: instructions })
}

function normalizeResponsesInputMessages(input: unknown): NormalizeResponsesInputMessagesResult {
  if (typeof input === 'string') {
    const normalizedInput = normalizeResponsesTextInput(input, 'gateway_responses_input_not_string')
    if (!normalizedInput.ok) {
      return normalizedInput
    }

    return Object.freeze({
      ok: true,
      value: Object.freeze([Object.freeze({ role: 'user' as const, content: normalizedInput.value })]),
    })
  }

  if (!Array.isArray(input)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_not_string' as const })
  }

  if (input.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_messages_empty' as const })
  }

  if (input.length > GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_messages_too_many' as const })
  }

  const messages: GatewayChatCompletionsMessage[] = []
  for (const message of input) {
    const normalizedMessage = normalizeResponsesInputMessage(message)
    if (!normalizedMessage.ok) {
      return normalizedMessage
    }
    messages.push(normalizedMessage.value)
  }

  return Object.freeze({ ok: true, value: Object.freeze(messages) })
}

function normalizeResponsesInputMessage(
  message: unknown,
): Readonly<{ ok: true; value: GatewayChatCompletionsMessage }> | Exclude<NormalizeResponsesInputMessagesResult, { ok: true }> {
  if (!isPlainJsonObject(message)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_not_object' as const })
  }

  if (message.type === 'function_call') {
    return normalizeResponsesFunctionCallMessage(message)
  }

  if (message.type === 'function_call_output') {
    return normalizeResponsesFunctionCallOutputMessage(message)
  }

  if (hasUnsupportedInputMessageField(message)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_unsupported_field' as const })
  }

  if (hasOwn(message, 'type') && message.type !== 'message') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_type_unsupported' as const })
  }

  if (!hasOwn(message, 'role') || !isResponsesInputRole(message.role)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_role_invalid' as const })
  }

  if (!hasOwn(message, 'content')) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_content_missing' as const })
  }

  const normalizedContent = normalizeResponsesTextInput(message.content, 'gateway_responses_input_message_content_missing')
  if (!normalizedContent.ok) {
    return normalizedContent
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      role: mapResponsesInputRole(message.role),
      content: normalizedContent.value,
    }),
  })
}

function normalizeResponsesFunctionCallMessage(
  message: Record<string, unknown>,
): Readonly<{ ok: true; value: GatewayChatCompletionsMessage }> | Exclude<NormalizeResponsesInputMessagesResult, { ok: true }> {
  if (hasUnsupportedFunctionCallField(message)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_unsupported_field' as const })
  }

  const callId = normalizeResponsesToolCallIdentifier(message.call_id)
  const name = normalizeResponsesToolCallIdentifier(message.name)
  if (callId === null || name === null || typeof message.arguments !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_invalid' as const })
  }

  const normalizedArguments = message.arguments.trim() || '{}'
  const content = `Function call ${name} (${callId}):\n${normalizedArguments}`
  if (content.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_invalid' as const })
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      role: 'assistant' as const,
      content,
    }),
  })
}

function normalizeResponsesFunctionCallOutputMessage(
  message: Record<string, unknown>,
): Readonly<{ ok: true; value: GatewayChatCompletionsMessage }> | Exclude<NormalizeResponsesInputMessagesResult, { ok: true }> {
  if (hasUnsupportedFunctionCallOutputField(message)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_unsupported_field' as const })
  }

  const callId = normalizeResponsesToolCallIdentifier(message.call_id)
  if (callId === null || typeof message.output !== 'string') {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_output_invalid' as const })
  }

  const output = message.output.trim()
  const content = `Function call output ${callId}:\n${output}`
  if (output.length === 0 || content.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_output_invalid' as const })
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      role: 'user' as const,
      content,
    }),
  })
}

function normalizeResponsesToolCallIdentifier(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalizedValue = value.trim()
  if (normalizedValue.length === 0 || normalizedValue.length > GATEWAY_RESPONSES_TOOL_CALL_IDENTIFIER_MAX_LENGTH) {
    return null
  }

  return normalizedValue
}

function normalizeResponsesTextInput(
  rawContent: unknown,
  nonStringErrorCode: 'gateway_responses_input_not_string' | 'gateway_responses_input_message_content_missing',
): NormalizeResponsesInputTextResult {
  if (typeof rawContent === 'string') {
    const content = rawContent.trim()
    if (content.length === 0) {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_blank' as const })
    }

    if (content.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_too_long' as const })
    }

    return Object.freeze({ ok: true, value: content })
  }

  if (!Array.isArray(rawContent)) {
    return Object.freeze({ ok: false, errorCode: nonStringErrorCode })
  }

  const textParts: string[] = []
  for (const part of rawContent) {
    if (!isPlainJsonObject(part) || !isResponsesInputTextType(part.type) || typeof part.text !== 'string') {
      return Object.freeze({ ok: false, errorCode: 'gateway_responses_unsupported_input_content_type' as const })
    }

    const text = part.text.trim()
    if (text.length > 0) {
      textParts.push(text)
    }
  }

  const joinedText = textParts.join('\n')
  if (joinedText.length === 0) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_content_blank' as const })
  }

  if (joinedText.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
    return Object.freeze({ ok: false, errorCode: 'gateway_responses_input_too_long' as const })
  }

  return Object.freeze({ ok: true, value: joinedText })
}

function hasUnsupportedTopLevelField(rawBody: Record<string, unknown>): boolean {
  const isCodexTextFallback = isCodexTextFallbackRequest(rawBody)

  return Reflect.ownKeys(rawBody).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    if (GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS)[number],
    )) {
      return false
    }

    if (key === 'tools' && Array.isArray(rawBody.tools) && rawBody.tools.length === 0) {
      return false
    }

    return !isCodexTextFallback || !GATEWAY_RESPONSES_CODEX_TEXT_FALLBACK_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_CODEX_TEXT_FALLBACK_FIELDS)[number],
    )
  })
}

function isCodexTextFallbackRequest(rawBody: Record<string, unknown>): boolean {
  if (!hasOwn(rawBody, 'client_metadata') || !isPlainJsonObject(rawBody.client_metadata)) {
    return false
  }

  const installationId = rawBody.client_metadata['x-codex-installation-id']
  return typeof installationId === 'string' && installationId.trim().length > 0
}

function hasUnsupportedInputMessageField(message: Record<string, unknown>): boolean {
  return Reflect.ownKeys(message).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_RESPONSES_SUPPORTED_INPUT_MESSAGE_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_SUPPORTED_INPUT_MESSAGE_FIELDS)[number],
    )
  })
}

function hasUnsupportedFunctionCallField(message: Record<string, unknown>): boolean {
  return Reflect.ownKeys(message).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_FIELDS)[number],
    )
  })
}

function hasUnsupportedFunctionCallOutputField(message: Record<string, unknown>): boolean {
  return Reflect.ownKeys(message).some((key) => {
    if (typeof key !== 'string') {
      return true
    }

    return !GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_OUTPUT_FIELDS.includes(
      key as (typeof GATEWAY_RESPONSES_SUPPORTED_FUNCTION_CALL_OUTPUT_FIELDS)[number],
    )
  })
}

function createResponsesSseEvent(type: string, fields: Readonly<Record<string, unknown>>): string {
  return `event: ${type}\ndata: ${JSON.stringify(Object.freeze({ type, ...fields }))}\n\n`
}

function isOpenAiChatCompletionChunk(value: unknown): value is OpenAiResponsesSourceChatCompletionChunk {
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

function isResponsesInputRole(value: unknown): value is (typeof GATEWAY_RESPONSES_INPUT_ROLES)[number] {
  return typeof value === 'string' && GATEWAY_RESPONSES_INPUT_ROLES.includes(value as (typeof GATEWAY_RESPONSES_INPUT_ROLES)[number])
}

function mapResponsesInputRole(role: (typeof GATEWAY_RESPONSES_INPUT_ROLES)[number]): GatewayChatCompletionsMessage['role'] {
  return role === 'developer' ? 'system' : role
}

function isResponsesInputTextType(value: unknown): value is (typeof GATEWAY_RESPONSES_INPUT_TEXT_TYPES)[number] {
  return typeof value === 'string' && GATEWAY_RESPONSES_INPUT_TEXT_TYPES.includes(value as (typeof GATEWAY_RESPONSES_INPUT_TEXT_TYPES)[number])
}

function isSafeToolName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/u.test(value.trim()) && value === value.trim()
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

function hasOwn<T extends object>(value: T, key: PropertyKey): key is keyof T {
  return Object.prototype.hasOwnProperty.call(value, key)
}
