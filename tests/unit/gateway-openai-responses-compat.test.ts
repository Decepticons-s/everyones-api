import { describe, expect, test } from 'vitest'

import {
  createChatCompletionRequestFromResponsesRequest,
  createOpenAiResponsesResponseFromChatCompletion,
  normalizeGatewayResponsesRequest,
} from '@/modules/gateway/gateway-openai-responses-compat'

describe('gateway openai responses compatibility', () => {
  test('normalizes minimal non-stream Responses input into chat completion request semantics', () => {
    const normalized = normalizeGatewayResponsesRequest(
      Object.freeze({
        model: ' gpt-5.5 ',
        input: ' Reply with hello. ',
        stream: false,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          input: 'Reply with hello.',
          stream: false,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected responses request to normalize')
    }

    const chatRequest = createChatCompletionRequestFromResponsesRequest(normalized.value)

    expect(chatRequest).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        stream: false,
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: 'Reply with hello.',
          }),
        ]),
      }),
    )
    expect(Object.isFrozen(chatRequest)).toBe(true)
  })

  test('rejects unsupported Responses input shapes before chat mapping', () => {
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: '', stream: false }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_input_blank' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: ['hi'] }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_input_not_string' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi', stream: true }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_stream_unsupported' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi', tools: [] }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_unsupported_top_level_field' }),
    )
  })

  test('formats chat completion output as sanitized Responses JSON without preserving chat internals', () => {
    const response = createOpenAiResponsesResponseFromChatCompletion(
      Object.freeze({
        id: 'resp_test_123',
        messageId: 'msg_test_123',
        chatCompletion: Object.freeze({
          id: 'chatcmpl_auth-id_should_not_escape',
          object: 'chat.completion' as const,
          created: 1_700_000_000,
          model: 'gpt-5.5',
          choices: Object.freeze([
            Object.freeze({
              index: 0,
              message: Object.freeze({ role: 'assistant' as const, content: 'hello world' }),
              finish_reason: 'length',
            }),
          ]),
          usage: Object.freeze({
            prompt_tokens: 3,
            completion_tokens: 2,
            total_tokens: 5,
          }),
        }),
      }),
    )

    expect(response).toEqual(
      Object.freeze({
        id: 'resp_test_123',
        object: 'response',
        created_at: 1_700_000_000,
        status: 'completed',
        model: 'gpt-5.5',
        output: Object.freeze([
          Object.freeze({
            id: 'msg_test_123',
            type: 'message',
            status: 'completed',
            role: 'assistant',
            content: Object.freeze([
              Object.freeze({
                type: 'output_text',
                text: 'hello world',
                annotations: Object.freeze([]),
              }),
            ]),
          }),
        ]),
        output_text: 'hello world',
        usage: Object.freeze({
          input_tokens: 3,
          output_tokens: 2,
          total_tokens: 5,
        }),
      }),
    )
    expect(JSON.stringify(response)).not.toContain('chatcmpl_auth-id_should_not_escape')
  })
})
