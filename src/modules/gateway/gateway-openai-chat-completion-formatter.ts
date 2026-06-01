export type GatewayResponseDeltaFrame = Readonly<{
  type: 'delta'
  delta: string
}>

export type GatewayResponseUsageFrame = Readonly<{
  type: 'usage'
  promptTokens: number
  completionTokens: number
}>

export type GatewayResponseToolCallDeltaFrame = Readonly<{
  type: 'tool_call_delta'
  toolCallDelta: Readonly<{
    index: number
    id?: string
    type?: 'function'
    function?: Readonly<{
      name?: string
      arguments?: string
    }>
  }>
}>

export type GatewayResponseDoneFrame = Readonly<{
  type: 'done'
}>

export type GatewayResponseFrame = GatewayResponseDeltaFrame | GatewayResponseUsageFrame | GatewayResponseToolCallDeltaFrame | GatewayResponseDoneFrame

type OpenAiUsage = Readonly<{
  promptTokens: number
  completionTokens: number
  totalTokens: number
}>

type CreateOpenAiChatCompletionResponseInput = Readonly<{
  id: string
  model: string
  nowUnixSeconds: number
  frames: readonly GatewayResponseFrame[]
  usage?: OpenAiUsage
}>

type CreateOpenAiChatCompletionSseEventsInput = Readonly<{
  id: string
  model: string
  nowUnixSeconds: number
  frames: readonly GatewayResponseFrame[]
}>

export type OpenAiChatCompletionResponse = Readonly<{
  id: string
  object: 'chat.completion'
  created: number
  model: string
  choices: readonly [
    Readonly<{
      index: 0
      message: Readonly<{
        role: 'assistant'
        content: string | null
        tool_calls?: readonly OpenAiChatToolCall[]
      }>
      finish_reason: 'stop' | 'tool_calls'
    }>,
  ]
  usage: Readonly<{
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }>
}>

export type OpenAiChatCompletionChunk = Readonly<{
  id: string
  object: 'chat.completion.chunk'
  created: number
  model: string
  choices: readonly [
    Readonly<{
      index: 0
      delta: Readonly<{ role: 'assistant' }> | Readonly<{ content: string }> | Readonly<{ tool_calls: readonly OpenAiChatToolCallDelta[] }> | Readonly<Record<string, never>>
      finish_reason: null | 'stop' | 'tool_calls'
    }>,
  ]
}>

type OpenAiChatCompletionChunkChoice = OpenAiChatCompletionChunk['choices'][0]

export const MAX_OPENAI_ASSISTANT_CONTENT_LENGTH = 128 * 1024

export type OpenAiChatToolCall = Readonly<{
  id: string
  type: 'function'
  function: Readonly<{
    name: string
    arguments: string
  }>
}>

export type OpenAiChatToolCallDelta = Readonly<{
  index: number
  id?: string
  type?: 'function'
  function?: Readonly<{
    name?: string
    arguments?: string
  }>
}>

function collectAssistantContent(frames: readonly GatewayResponseFrame[]): string {
  const chunks: string[] = []
  let totalContentLength = 0

  for (const frame of frames) {
    if (frame.type === 'done') {
      break
    }

    if (frame.type !== 'delta') {
      continue
    }

    totalContentLength += frame.delta.length
    if (totalContentLength > MAX_OPENAI_ASSISTANT_CONTENT_LENGTH) {
      throw new Error('upstream_unavailable')
    }

    chunks.push(frame.delta)
  }

  return chunks.join('')
}

function collectToolCalls(frames: readonly GatewayResponseFrame[]): readonly OpenAiChatToolCall[] {
  const toolCallsByIndex = new Map<number, { id?: string; name?: string; arguments: string }>()

  for (const frame of frames) {
    if (frame.type === 'done') {
      break
    }

    if (frame.type !== 'tool_call_delta') {
      continue
    }

    const existing = toolCallsByIndex.get(frame.toolCallDelta.index) ?? { arguments: '' }
    const next = {
      id: frame.toolCallDelta.id ?? existing.id,
      name: frame.toolCallDelta.function?.name ?? existing.name,
      arguments: existing.arguments + (frame.toolCallDelta.function?.arguments ?? ''),
    }
    if (next.arguments.length > MAX_OPENAI_ASSISTANT_CONTENT_LENGTH) {
      throw new Error('upstream_unavailable')
    }
    toolCallsByIndex.set(frame.toolCallDelta.index, next)
  }

  return Object.freeze(
    Array.from(toolCallsByIndex.entries())
      .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
      .map(([, toolCall]) => {
        if (!toolCall.id || !toolCall.name) {
          throw new Error('upstream_unavailable')
        }
        return Object.freeze({
          id: toolCall.id,
          type: 'function' as const,
          function: Object.freeze({
            name: toolCall.name,
            arguments: toolCall.arguments,
          }),
        })
      }),
  )
}

function collectUsageFromFrames(frames: readonly GatewayResponseFrame[]): OpenAiUsage {
  for (const frame of frames) {
    if (frame.type === 'usage') {
      return Object.freeze({
        promptTokens: frame.promptTokens,
        completionTokens: frame.completionTokens,
        totalTokens: frame.promptTokens + frame.completionTokens,
      })
    }
  }
  return Object.freeze({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
}

function createSseDataLine(payload: string): string {
  return `data: ${payload}\n\n`
}

export function createOpenAiChatCompletionSseEvents(input: CreateOpenAiChatCompletionSseEventsInput): readonly string[] {
  const events: string[] = []

  const roleChoices: OpenAiChatCompletionChunk['choices'] = Object.freeze([
    Object.freeze<OpenAiChatCompletionChunkChoice>({
      index: 0,
      delta: Object.freeze({ role: 'assistant' }),
      finish_reason: null,
    }),
  ])

  const roleChunk: OpenAiChatCompletionChunk = Object.freeze({
    id: input.id,
    object: 'chat.completion.chunk',
    created: input.nowUnixSeconds,
    model: input.model,
    choices: roleChoices,
  })
  events.push(createSseDataLine(JSON.stringify(roleChunk)))

  let totalContentLength = 0
  let totalToolArgumentsLength = 0
  let emittedToolCall = false
  for (const frame of input.frames) {
    if (frame.type === 'done') {
      break
    }

    if (frame.type === 'delta') {
      totalContentLength += frame.delta.length
      if (totalContentLength > MAX_OPENAI_ASSISTANT_CONTENT_LENGTH) {
        throw new Error('upstream_unavailable')
      }

      const deltaChoices: OpenAiChatCompletionChunk['choices'] = Object.freeze([
        Object.freeze<OpenAiChatCompletionChunkChoice>({
          index: 0,
          delta: Object.freeze({ content: frame.delta }),
          finish_reason: null,
        }),
      ])

      const deltaChunk: OpenAiChatCompletionChunk = Object.freeze({
        id: input.id,
        object: 'chat.completion.chunk',
        created: input.nowUnixSeconds,
        model: input.model,
        choices: deltaChoices,
      })
      events.push(createSseDataLine(JSON.stringify(deltaChunk)))
      continue
    }

    if (frame.type !== 'tool_call_delta') {
      continue
    }

    emittedToolCall = true
    totalToolArgumentsLength += frame.toolCallDelta.function?.arguments?.length ?? 0
    if (totalToolArgumentsLength > MAX_OPENAI_ASSISTANT_CONTENT_LENGTH) {
      throw new Error('upstream_unavailable')
    }

    const toolCallChoices: OpenAiChatCompletionChunk['choices'] = Object.freeze([
      Object.freeze<OpenAiChatCompletionChunkChoice>({
        index: 0,
        delta: Object.freeze({
          tool_calls: Object.freeze([toOpenAiChatToolCallDelta(frame.toolCallDelta)]),
        }),
        finish_reason: null,
      }),
    ])
    const toolCallChunk: OpenAiChatCompletionChunk = Object.freeze({
      id: input.id,
      object: 'chat.completion.chunk',
      created: input.nowUnixSeconds,
      model: input.model,
      choices: toolCallChoices,
    })
    events.push(createSseDataLine(JSON.stringify(toolCallChunk)))
  }

  const doneChoices: OpenAiChatCompletionChunk['choices'] = Object.freeze([
    Object.freeze<OpenAiChatCompletionChunkChoice>({
      index: 0,
      delta: Object.freeze({}),
      finish_reason: emittedToolCall ? 'tool_calls' : 'stop',
    }),
  ])

  const doneChunk: OpenAiChatCompletionChunk = Object.freeze({
    id: input.id,
    object: 'chat.completion.chunk',
    created: input.nowUnixSeconds,
    model: input.model,
    choices: doneChoices,
  })
  events.push(createSseDataLine(JSON.stringify(doneChunk)))
  events.push(createSseDataLine('[DONE]'))

  return Object.freeze(events)
}

export function createOpenAiChatCompletionResponse(input: CreateOpenAiChatCompletionResponseInput): OpenAiChatCompletionResponse {
  const usage = input.usage ?? collectUsageFromFrames(input.frames)
  const content = collectAssistantContent(input.frames)
  const toolCalls = collectToolCalls(input.frames)
  const hasToolCalls = toolCalls.length > 0

  const choices: OpenAiChatCompletionResponse['choices'] = Object.freeze([
    Object.freeze({
      index: 0,
      message: Object.freeze({
        role: 'assistant' as const,
        content: hasToolCalls && content.length === 0 ? null : content,
        ...(hasToolCalls ? { tool_calls: toolCalls } : {}),
      }),
      finish_reason: hasToolCalls ? 'tool_calls' as const : 'stop' as const,
    }),
  ])

  return Object.freeze({
    id: input.id,
    object: 'chat.completion',
    created: input.nowUnixSeconds,
    model: input.model,
    choices,
    usage: Object.freeze({
      prompt_tokens: usage.promptTokens,
      completion_tokens: usage.completionTokens,
      total_tokens: usage.totalTokens,
    }),
  })
}

function toOpenAiChatToolCallDelta(delta: GatewayResponseToolCallDeltaFrame['toolCallDelta']): OpenAiChatToolCallDelta {
  return Object.freeze({
    index: delta.index,
    ...(delta.id ? { id: delta.id } : {}),
    ...(delta.type ? { type: delta.type } : {}),
    ...(delta.function
      ? {
          function: Object.freeze({
            ...(delta.function.name ? { name: delta.function.name } : {}),
            ...(typeof delta.function.arguments === 'string' ? { arguments: delta.function.arguments } : {}),
          }),
        }
      : {}),
  })
}
