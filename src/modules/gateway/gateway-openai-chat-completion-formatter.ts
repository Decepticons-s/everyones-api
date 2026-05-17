export type GatewayResponseDeltaFrame = Readonly<{
  type: 'delta'
  delta: string
}>

export type GatewayResponseUsageFrame = Readonly<{
  type: 'usage'
  promptTokens: number
  completionTokens: number
}>

export type GatewayResponseDoneFrame = Readonly<{
  type: 'done'
}>

export type GatewayResponseFrame = GatewayResponseDeltaFrame | GatewayResponseUsageFrame | GatewayResponseDoneFrame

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
      message: Readonly<{ role: 'assistant'; content: string }>
      finish_reason: 'stop'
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
      delta: Readonly<{ role: 'assistant' }> | Readonly<{ content: string }> | Readonly<Record<string, never>>
      finish_reason: null | 'stop'
    }>,
  ]
}>

type OpenAiChatCompletionChunkChoice = OpenAiChatCompletionChunk['choices'][0]

export const MAX_OPENAI_ASSISTANT_CONTENT_LENGTH = 128 * 1024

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
  for (const frame of input.frames) {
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
  }

  const doneChoices: OpenAiChatCompletionChunk['choices'] = Object.freeze([
    Object.freeze<OpenAiChatCompletionChunkChoice>({
      index: 0,
      delta: Object.freeze({}),
      finish_reason: 'stop',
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

  const choices: OpenAiChatCompletionResponse['choices'] = Object.freeze([
    Object.freeze({
      index: 0,
      message: Object.freeze({ role: 'assistant', content }),
      finish_reason: 'stop',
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
