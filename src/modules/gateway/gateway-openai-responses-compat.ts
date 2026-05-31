import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  type GatewayChatCompletionsRequest,
} from '@/modules/gateway/gateway-chat-completions-request-contract'
const GATEWAY_RESPONSES_SUPPORTED_TOP_LEVEL_FIELDS = Object.freeze(['model', 'input', 'stream'] as const)

export type GatewayResponsesRequest = Readonly<{
  model: string
  input: string
  stream: boolean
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

export type OpenAiResponsesSourceChatCompletionChunk = Readonly<{
  object: 'chat.completion.chunk'
  choices: readonly Readonly<{
    delta: Readonly<{ role?: string; content?: string }>
    finish_reason: null | 'stop'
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
}>

export type ConvertOpenAiSseEventBlockToResponsesSseEventsResult = OpenAiResponsesSseEventsResult & Readonly<{
  outputTextDelta: string
  terminal: boolean
}>

export type CreateOpenAiResponsesSseStopEventsInput = OpenAiResponsesSseMetadata & Readonly<{
  outputText: string
  sequenceNumber: number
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
      input: normalizedInput,
      stream: normalizedStream,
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
    stream: request.stream,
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

export function createOpenAiResponsesSseEventsFromOpenAiSse(
  input: CreateOpenAiResponsesSseEventsFromOpenAiSseInput,
): readonly string[] {
  const events: string[] = []
  const startEvents = createOpenAiResponsesSseStartEvents(input)
  events.push(...startEvents.events)

  let sequenceNumber = startEvents.nextSequenceNumber
  let outputText = ''
  let sawTerminal = false
  const normalizedBody = input.openAiSseBody.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')

  for (const eventBlock of normalizedBody.split(/\n\n/u)) {
    const converted = convertOpenAiSseEventBlockToResponsesSseEvents(
      Object.freeze({
        eventBlock,
        messageId: input.messageId,
        sequenceNumber,
      }),
    )
    events.push(...converted.events)
    sequenceNumber = converted.nextSequenceNumber
    outputText += converted.outputTextDelta
    if (outputText.length > GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH) {
      throw new Error('upstream_unavailable')
    }
    sawTerminal = sawTerminal || converted.terminal
  }

  if (!sawTerminal) {
    throw new Error('upstream_unavailable')
  }

  const stopEvents = createOpenAiResponsesSseStopEvents(
    Object.freeze({
      id: input.id,
      messageId: input.messageId,
      model: input.model,
      createdAt: input.createdAt,
      outputText,
      sequenceNumber,
    }),
  )
  events.push(...stopEvents.events)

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
  pushEvent(
    'response.output_item.added',
    Object.freeze({
      output_index: 0,
      item: Object.freeze({
        id: input.messageId,
        type: 'message' as const,
        status: 'in_progress' as const,
        role: 'assistant' as const,
        content: Object.freeze([]),
      }),
    }),
  )
  pushEvent(
    'response.content_part.added',
    Object.freeze({
      item_id: input.messageId,
      output_index: 0,
      content_index: 0,
      part: Object.freeze({
        type: 'output_text' as const,
        text: '',
        annotations: Object.freeze([]),
      }),
    }),
  )

  return Object.freeze({ events: Object.freeze(events), nextSequenceNumber: sequenceNumber })
}

export function convertOpenAiSseEventBlockToResponsesSseEvents(
  input: ConvertOpenAiSseEventBlockToResponsesSseEventsInput,
): ConvertOpenAiSseEventBlockToResponsesSseEventsResult {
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
    return Object.freeze({
      events: Object.freeze([]),
      nextSequenceNumber: input.sequenceNumber,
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
    events.push(
      createResponsesSseEvent(
        'response.output_text.delta',
        Object.freeze({
          item_id: input.messageId,
          output_index: 0,
          content_index: 0,
          delta,
          sequence_number: nextSequenceNumber,
        }),
      ),
    )
    nextSequenceNumber += 1
  }

  return Object.freeze({
    events: Object.freeze(events),
    nextSequenceNumber,
    outputTextDelta: delta,
    terminal: firstChoice?.finish_reason === 'stop',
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

  return firstChoice.finish_reason === null || firstChoice.finish_reason === 'stop'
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
