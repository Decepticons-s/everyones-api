import { describe, expect, test } from 'vitest'

import {
  createOpenAiChatCompletionResponse,
  type GatewayResponseFrame,
} from '@/modules/gateway/gateway-openai-chat-completion-formatter'

describe('gateway openai chat completion formatter', () => {
  test('formats non-stream response with concatenated delta content and provided usage', () => {
    const frames: readonly GatewayResponseFrame[] = Object.freeze([
      Object.freeze({ type: 'delta', delta: 'hello ' }),
      Object.freeze({ type: 'delta', delta: 'world' }),
      Object.freeze({ type: 'done' }),
    ])

    const result = createOpenAiChatCompletionResponse({
      model: 'gpt-5.5',
      frames,
      usage: Object.freeze({ promptTokens: 3, completionTokens: 2, totalTokens: 5 }),
      nowUnixSeconds: 1_700_000_000,
      id: 'chatcmpl_test_123',
    })

    expect(result).toEqual(
      Object.freeze({
        id: 'chatcmpl_test_123',
        object: 'chat.completion',
        created: 1_700_000_000,
        model: 'gpt-5.5',
        choices: Object.freeze([
          Object.freeze({
            index: 0,
            message: Object.freeze({ role: 'assistant', content: 'hello world' }),
            finish_reason: 'stop',
          }),
        ]),
        usage: Object.freeze({
          prompt_tokens: 3,
          completion_tokens: 2,
          total_tokens: 5,
        }),
      }),
    )
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('defaults usage to safe zeros and content to empty string when only done frame exists', () => {
    const result = createOpenAiChatCompletionResponse({
      model: 'gpt-5.5',
      frames: Object.freeze([Object.freeze({ type: 'done' })]),
      nowUnixSeconds: 1_700_000_100,
      id: 'chatcmpl_test_zeros',
    })

    expect(result.choices[0]?.message.content).toBe('')
    expect(result.usage).toEqual(
      Object.freeze({
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      }),
    )
  })

  test('ignores delta frames after done and keeps deterministic contract shape', () => {
    const result = createOpenAiChatCompletionResponse({
      model: 'gpt-5.5',
      frames: Object.freeze([
        Object.freeze({ type: 'delta', delta: 'a' }),
        Object.freeze({ type: 'done' }),
        Object.freeze({ type: 'delta', delta: 'b' }),
      ]),
      nowUnixSeconds: 1_700_000_200,
      id: 'chatcmpl_test_done_cutoff',
    })

    expect(result.choices).toHaveLength(1)
    expect(result.choices[0]).toEqual(
      Object.freeze({
        index: 0,
        message: Object.freeze({ role: 'assistant', content: 'a' }),
        finish_reason: 'stop',
      }),
    )
  })

  test('throws when total assistant content exceeds the formatter max bound', () => {
    const oversizedChunk = 'a'.repeat(131_073)

    expect(() => {
      createOpenAiChatCompletionResponse({
        model: 'gpt-5.5',
        frames: Object.freeze([
          Object.freeze({ type: 'delta', delta: oversizedChunk }),
          Object.freeze({ type: 'done' }),
        ]),
        nowUnixSeconds: 1_700_000_300,
        id: 'chatcmpl_test_overflow',
      })
    }).toThrowError('upstream_unavailable')
  })
})
