import { describe, expect, test } from 'vitest'

import {
  createOpenAiChatCompletionResponse,
  createOpenAiChatCompletionSseEvents,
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

  test('formats non-stream tool call frames into OpenAI-compatible assistant tool_calls', () => {
    const result = createOpenAiChatCompletionResponse({
      model: 'gpt-5.5',
      frames: Object.freeze([
        Object.freeze({
          type: 'tool_call_delta',
          toolCallDelta: Object.freeze({
            index: 0,
            id: 'call_123',
            type: 'function',
            function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"' }),
          }),
        }),
        Object.freeze({
          type: 'tool_call_delta',
          toolCallDelta: Object.freeze({
            index: 0,
            function: Object.freeze({ arguments: 'pwd"}' }),
          }),
        }),
        Object.freeze({ type: 'usage', promptTokens: 7, completionTokens: 3 }),
        Object.freeze({ type: 'done' }),
      ]),
      nowUnixSeconds: 1_700_000_350,
      id: 'chatcmpl_test_tool_call',
    })

    expect(result.choices[0]).toEqual(
      Object.freeze({
        index: 0,
        message: Object.freeze({
          role: 'assistant',
          content: null,
          tool_calls: Object.freeze([
            Object.freeze({
              id: 'call_123',
              type: 'function',
              function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"pwd"}' }),
            }),
          ]),
        }),
        finish_reason: 'tool_calls',
      }),
    )
    expect(result.usage).toEqual(Object.freeze({ prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 }))
    expect(Object.isFrozen(result.choices[0]?.message.tool_calls)).toBe(true)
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

  test('serializes buffered stream frames into OpenAI-compatible SSE events with stable id and created', () => {
    const events = createOpenAiChatCompletionSseEvents(
      Object.freeze({
        id: 'chatcmpl_stream_123',
        model: 'gpt-5.5',
        nowUnixSeconds: 1_700_000_400,
        frames: Object.freeze([
          Object.freeze({ type: 'delta', delta: 'hello ' }),
          Object.freeze({ type: 'delta', delta: 'world' }),
          Object.freeze({ type: 'done' }),
          Object.freeze({ type: 'delta', delta: 'ignored-after-done' }),
        ]),
      }),
    )

    expect(events).toEqual(
      Object.freeze([
        'data: {"id":"chatcmpl_stream_123","object":"chat.completion.chunk","created":1700000400,"model":"gpt-5.5","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_123","object":"chat.completion.chunk","created":1700000400,"model":"gpt-5.5","choices":[{"index":0,"delta":{"content":"hello "},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_123","object":"chat.completion.chunk","created":1700000400,"model":"gpt-5.5","choices":[{"index":0,"delta":{"content":"world"},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_123","object":"chat.completion.chunk","created":1700000400,"model":"gpt-5.5","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    )
  })

  test('serializes streaming tool call deltas in original frame order', () => {
    const events = createOpenAiChatCompletionSseEvents(
      Object.freeze({
        id: 'chatcmpl_stream_tool_call',
        model: 'gpt-5.5',
        nowUnixSeconds: 1_700_000_450,
        frames: Object.freeze([
          Object.freeze({ type: 'delta', delta: 'checking ' }),
          Object.freeze({
            type: 'tool_call_delta',
            toolCallDelta: Object.freeze({
              index: 0,
              id: 'call_123',
              type: 'function',
              function: Object.freeze({ name: 'exec_command', arguments: '{"cmd":"' }),
            }),
          }),
          Object.freeze({ type: 'delta', delta: 'cwd' }),
          Object.freeze({
            type: 'tool_call_delta',
            toolCallDelta: Object.freeze({ index: 0, function: Object.freeze({ arguments: 'pwd"}' }) }),
          }),
          Object.freeze({ type: 'done' }),
        ]),
      }),
    )

    expect(events).toEqual(
      Object.freeze([
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{"content":"checking "},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_123","type":"function","function":{"name":"exec_command","arguments":"{\\"cmd\\":\\""}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{"content":"cwd"},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"pwd\\"}"}}]},"finish_reason":null}]}\n\n',
        'data: {"id":"chatcmpl_stream_tool_call","object":"chat.completion.chunk","created":1700000450,"model":"gpt-5.5","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    )
  })

  test('throws for stream serialization when content bound is exceeded', () => {
    expect(() => {
      createOpenAiChatCompletionSseEvents(
        Object.freeze({
          id: 'chatcmpl_stream_overflow',
          model: 'gpt-5.5',
          nowUnixSeconds: 1_700_000_500,
          frames: Object.freeze([
            Object.freeze({ type: 'delta', delta: 'a'.repeat(131_073) }),
            Object.freeze({ type: 'done' }),
          ]),
        }),
      )
    }).toThrowError('upstream_unavailable')
  })
})
