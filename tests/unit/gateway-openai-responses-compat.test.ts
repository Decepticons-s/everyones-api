import { describe, expect, test } from 'vitest'

import {
  createChatCompletionRequestFromResponsesRequest,
  createOpenAiResponsesResponseFromChatCompletion,
  createOpenAiResponsesSseEventsFromOpenAiSse,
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
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: 'Reply with hello.',
            }),
          ]),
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

  test('normalizes streaming Responses input into streaming chat completion request semantics', () => {
    const normalized = normalizeGatewayResponsesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        input: 'stream hello',
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: 'stream hello',
            }),
          ]),
          stream: true,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected responses request to normalize')
    }

    expect(createChatCompletionRequestFromResponsesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        stream: true,
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: 'stream hello',
          }),
        ]),
      }),
    )
  })

  test('normalizes Responses message arrays with instructions and text content parts', () => {
    const normalized = normalizeGatewayResponsesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        instructions: ' Be concise. ',
        input: Object.freeze([
          Object.freeze({
            type: 'message',
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'input_text', text: ' First line. ' }),
              Object.freeze({ type: 'input_text', text: ' Second line. ' }),
            ]),
          }),
          Object.freeze({
            type: 'message',
            role: 'assistant',
            content: Object.freeze([Object.freeze({ type: 'output_text', text: ' Prior answer. ' })]),
          }),
          Object.freeze({
            type: 'message',
            role: 'developer',
            content: ' Developer note. ',
          }),
        ]),
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([
            Object.freeze({ role: 'system', content: 'Be concise.' }),
            Object.freeze({ role: 'user', content: 'First line.\nSecond line.' }),
            Object.freeze({ role: 'assistant', content: 'Prior answer.' }),
            Object.freeze({ role: 'system', content: 'Developer note.' }),
          ]),
          stream: true,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected responses request to normalize')
    }

    expect(createChatCompletionRequestFromResponsesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        stream: true,
        messages: Object.freeze([
          Object.freeze({ role: 'system', content: 'Be concise.' }),
          Object.freeze({ role: 'user', content: 'First line.\nSecond line.' }),
          Object.freeze({ role: 'assistant', content: 'Prior answer.' }),
          Object.freeze({ role: 'system', content: 'Developer note.' }),
        ]),
      }),
    )
  })

  test('normalizes Codex CLI function tools into chat completion tool config', () => {
    const normalized = normalizeGatewayResponsesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        instructions: ` ${'system guidance '.repeat(900)} `,
        input: Object.freeze([
          Object.freeze({
            type: 'message',
            role: 'developer',
            content: Object.freeze([Object.freeze({ type: 'input_text', text: ' Use a terse answer. ' })]),
          }),
          Object.freeze({
            type: 'message',
            role: 'user',
            content: Object.freeze([Object.freeze({ type: 'input_text', text: ' Reply with exactly: gateway-ok ' })]),
          }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            name: 'exec_command',
            parameters: Object.freeze({ type: 'object' }),
          }),
          Object.freeze({
            type: 'custom',
            name: 'apply_patch',
            description: 'Custom grammar tool that the chat bridge cannot express.',
          }),
          Object.freeze({
            type: 'web_search',
          }),
        ]),
        tool_choice: 'auto',
        parallel_tool_calls: true,
        reasoning: Object.freeze({ effort: 'medium' }),
        store: false,
        stream: true,
        include: Object.freeze(['reasoning.encrypted_content']),
        prompt_cache_key: 'cache-key',
        text: Object.freeze({ verbosity: 'low' }),
        client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([
            Object.freeze({ role: 'system', content: 'system guidance '.repeat(900).trim() }),
            Object.freeze({ role: 'system', content: 'Use a terse answer.' }),
            Object.freeze({ role: 'user', content: 'Reply with exactly: gateway-ok' }),
          ]),
          stream: true,
          toolConfig: Object.freeze({
            tools: Object.freeze([
              Object.freeze({
                type: 'function',
                function: Object.freeze({
                  name: 'exec_command',
                  parameters: Object.freeze({ type: 'object' }),
                }),
              }),
            ]),
            toolChoice: 'auto',
            parallelToolCalls: true,
          }),
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected responses request to normalize')
    }

    expect(createChatCompletionRequestFromResponsesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        messages: Object.freeze([
          Object.freeze({ role: 'system', content: 'system guidance '.repeat(900).trim() }),
          Object.freeze({ role: 'system', content: 'Use a terse answer.' }),
          Object.freeze({ role: 'user', content: 'Reply with exactly: gateway-ok' }),
        ]),
        stream: true,
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            function: Object.freeze({
              name: 'exec_command',
              parameters: Object.freeze({ type: 'object' }),
            }),
          }),
        ]),
        tool_choice: 'auto',
        parallel_tool_calls: true,
      }),
    )
  })

  test('normalizes Responses function call transcripts from client tool loops', () => {
    const normalized = normalizeGatewayResponsesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        input: Object.freeze([
          Object.freeze({
            type: 'message',
            role: 'assistant',
            content: Object.freeze([Object.freeze({ type: 'output_text', text: ' I will inspect the project. ' })]),
          }),
          Object.freeze({
            type: 'function_call',
            call_id: ' call_abc ',
            name: ' exec_command ',
            arguments: ' {"cmd":"pwd"} ',
            status: 'completed',
          }),
          Object.freeze({
            type: 'function_call_output',
            call_id: ' call_abc ',
            output: ' /tmp/project ',
            status: 'completed',
          }),
          Object.freeze({
            type: 'message',
            role: 'user',
            content: Object.freeze([Object.freeze({ type: 'input_text', text: ' Continue. ' })]),
          }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            name: 'exec_command',
            parameters: Object.freeze({ type: 'object' }),
          }),
        ]),
        tool_choice: 'auto',
        stream: false,
        client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([
            Object.freeze({ role: 'assistant', content: 'I will inspect the project.' }),
            Object.freeze({ role: 'assistant', content: 'Function call exec_command (call_abc):\n{"cmd":"pwd"}' }),
            Object.freeze({ role: 'user', content: 'Function call output call_abc:\n/tmp/project' }),
            Object.freeze({ role: 'user', content: 'Continue.' }),
          ]),
          stream: false,
          toolConfig: Object.freeze({
            tools: Object.freeze([
              Object.freeze({
                type: 'function',
                function: Object.freeze({
                  name: 'exec_command',
                  parameters: Object.freeze({ type: 'object' }),
                }),
              }),
            ]),
            toolChoice: 'auto',
          }),
        }),
      }),
    )
  })

  test('rejects unsupported Responses input shapes before chat mapping', () => {
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: '', stream: false }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_input_blank' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: ['hi'] }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_input_message_not_object' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi', stream: 'yes' }))).toEqual(
      Object.freeze({ ok: false, errorCode: 'gateway_responses_stream_not_boolean' }),
    )
    expect(normalizeGatewayResponsesRequest(Object.freeze({ model: 'gpt-5.5', input: 'hi', tools: [] }))).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: false,
        }),
      }),
    )
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: 'hi',
          tools: Object.freeze([Object.freeze({ type: 'function', name: 'bad name' })]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' }))
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: 'hi',
          tools: Object.freeze([Object.freeze({ type: 'custom', name: 'apply_patch' })]),
          tool_choice: 'required',
          client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_tool_config_invalid' }))
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: Object.freeze([
            Object.freeze({
              type: 'message',
              role: 'user',
              content: Object.freeze([Object.freeze({ type: 'input_image', image_url: 'https://example.com/image.png' })]),
            }),
          ]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_unsupported_input_content_type' }))
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          instructions: Object.freeze([{ type: 'input_text', text: 'hi' }]),
          input: 'hi',
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_instructions_not_string' }))
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: Object.freeze([Object.freeze({ type: 'function_call', call_id: 'call_abc', name: '', arguments: '{}' })]),
          client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_invalid' }))
    expect(
      normalizeGatewayResponsesRequest(
        Object.freeze({
          model: 'gpt-5.5',
          input: Object.freeze([
            Object.freeze({ type: 'function_call_output', call_id: 'call_abc', output: 'x'.repeat(65_537) }),
          ]),
          client_metadata: Object.freeze({ 'x-codex-installation-id': 'test-installation' }),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_responses_function_call_output_invalid' }))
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

  test('formats chat completion tool calls as Responses function_call output items', () => {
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
              message: Object.freeze({
                role: 'assistant' as const,
                content: null,
                tool_calls: Object.freeze([
                  Object.freeze({
                    id: 'call_exec_123',
                    type: 'function' as const,
                    function: Object.freeze({
                      name: 'exec_command',
                      arguments: '{"cmd":"pwd"}',
                    }),
                  }),
                ]),
              }),
              finish_reason: 'tool_calls',
            }),
          ]),
          usage: Object.freeze({
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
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
            id: 'fc_call_exec_123',
            type: 'function_call',
            status: 'completed',
            call_id: 'call_exec_123',
            name: 'exec_command',
            arguments: '{"cmd":"pwd"}',
          }),
        ]),
        output_text: '',
        usage: Object.freeze({
          input_tokens: 10,
          output_tokens: 5,
          total_tokens: 15,
        }),
      }),
    )
    expect(JSON.stringify(response)).not.toContain('chatcmpl_auth-id_should_not_escape')
  })

  test('formats OpenAI chat SSE as text-only Responses stream events', () => {
    const events = createOpenAiResponsesSseEventsFromOpenAiSse(
      Object.freeze({
        id: 'resp_test_123',
        messageId: 'msg_test_123',
        model: 'gpt-5.5',
        createdAt: 1_700_000_000,
        openAiSseBody: [
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"hel"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"lo"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
      }),
    )
    const body = events.join('')

    expect(body).toContain('event: response.created')
    expect(body).toContain('event: response.output_item.added')
    expect(body).toContain('event: response.content_part.added')
    expect(body).toContain('event: response.output_text.delta')
    expect(body).toContain('"delta":"hel"')
    expect(body).toContain('"delta":"lo"')
    expect(body).toContain('event: response.output_text.done')
    expect(body).toContain('"text":"hello"')
    expect(body).toContain('event: response.content_part.done')
    expect(body).toContain('event: response.output_item.done')
    expect(body).toContain('event: response.completed')
    expect(body).not.toContain('[DONE]')
    expect(body).not.toContain('chatcmpl_')
  })

  test('formats OpenAI chat SSE tool calls as Responses function_call stream events', () => {
    const events = createOpenAiResponsesSseEventsFromOpenAiSse(
      Object.freeze({
        id: 'resp_test_123',
        messageId: 'msg_test_123',
        model: 'gpt-5.5',
        createdAt: 1_700_000_000,
        openAiSseBody: [
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_exec_123","type":"function","function":{"name":"exec_command","arguments":"{\\"cmd\\":\\""}}]},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"pwd\\"}"}}]},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
      }),
    )
    const body = events.join('')

    expect(body).toContain('event: response.created')
    expect(body).toContain('event: response.output_item.added')
    expect(body).toContain('"type":"function_call"')
    expect(body).toContain('"call_id":"call_exec_123"')
    expect(body).toContain('"name":"exec_command"')
    expect(body).toContain('event: response.function_call_arguments.delta')
    expect(body).toContain('"delta":"{\\"cmd\\":\\""')
    expect(body).toContain('"delta":"pwd\\"}"')
    expect(body).toContain('event: response.function_call_arguments.done')
    expect(body).toContain('"arguments":"{\\"cmd\\":\\"pwd\\"}"')
    expect(body).toContain('event: response.output_item.done')
    expect(body).toContain('event: response.completed')
    expect(body).not.toContain('chatcmpl_')
  })

  test('rejects malformed OpenAI chat SSE before formatting Responses stream', () => {
    expect(() =>
      createOpenAiResponsesSseEventsFromOpenAiSse(
        Object.freeze({
          id: 'resp_test_123',
          messageId: 'msg_test_123',
          model: 'gpt-5.5',
          createdAt: 1_700_000_000,
          openAiSseBody: 'data: {"object":"unexpected"}\n\n',
        }),
      ),
    ).toThrow('upstream_unavailable')
  })
})
