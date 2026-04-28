export type GatewayResponseDeltaFrame = Readonly<{
  type: 'delta'
  delta: string
}>

export type GatewayResponseDoneFrame = Readonly<{
  type: 'done'
}>

export type GatewayResponseFrame = GatewayResponseDeltaFrame | GatewayResponseDoneFrame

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

const MAX_ASSISTANT_CONTENT_LENGTH = 128 * 1024

function collectAssistantContent(frames: readonly GatewayResponseFrame[]): string {
  const chunks: string[] = []
  let totalContentLength = 0

  for (const frame of frames) {
    if (frame.type === 'done') {
      break
    }

    totalContentLength += frame.delta.length
    if (totalContentLength > MAX_ASSISTANT_CONTENT_LENGTH) {
      throw new Error('upstream_unavailable')
    }

    chunks.push(frame.delta)
  }

  return chunks.join('')
}

export function createOpenAiChatCompletionResponse(input: CreateOpenAiChatCompletionResponseInput): OpenAiChatCompletionResponse {
  const usage = input.usage ?? Object.freeze({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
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
