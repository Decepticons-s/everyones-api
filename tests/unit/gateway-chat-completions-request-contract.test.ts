import { describe, expect, test } from 'vitest'

import {
  GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES,
  GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES,
  GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH,
  GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH,
  normalizeGatewayChatCompletionsRequest,
  type GatewayChatCompletionsParseErrorCode,
} from '@/modules/gateway/gateway-chat-completions-request-contract'

describe('gateway chat completions request contract', () => {
  test('exports canonical frozen parse error code list', () => {
    expect(Object.isFrozen(GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES)).toBe(true)
    expect(GATEWAY_CHAT_COMPLETIONS_PARSE_ERROR_CODES).toEqual([
      'gateway_chat_completions_body_not_object',
      'gateway_chat_completions_unsupported_openai_tools_or_functions',
      'gateway_chat_completions_unsupported_response_format',
      'gateway_chat_completions_unsupported_top_level_field',
      'gateway_chat_completions_model_missing',
      'gateway_chat_completions_model_not_string',
      'gateway_chat_completions_model_blank',
      'gateway_chat_completions_model_too_long',
      'gateway_chat_completions_messages_missing',
      'gateway_chat_completions_messages_not_array',
      'gateway_chat_completions_messages_empty',
      'gateway_chat_completions_messages_too_many',
      'gateway_chat_completions_message_not_object',
      'gateway_chat_completions_message_role_invalid',
      'gateway_chat_completions_unsupported_multimodal_content',
      'gateway_chat_completions_unsupported_message_field',
      'gateway_chat_completions_message_content_not_string',
      'gateway_chat_completions_message_content_blank',
      'gateway_chat_completions_message_content_too_long',
      'gateway_chat_completions_stream_not_boolean',
    ])
  })
  test('normalizes valid request and defaults stream to false', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: '  gpt-4o-mini  ',
      messages: [
        { role: 'system', content: '  policy  ' },
        { role: 'user', content: ' hello ' },
        { role: 'assistant', content: ' world  ' },
      ],
    })

    expect(result).toEqual({
      ok: true,
      value: {
        model: 'gpt-4o-mini',
        stream: false,
        messages: [
          { role: 'system', content: 'policy' },
          { role: 'user', content: 'hello' },
          { role: 'assistant', content: 'world' },
        ],
      },
    })
  })

  test('preserves message order and freezes returned structures', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      stream: true,
      messages: [
        { role: 'assistant', content: 'three' },
        { role: 'system', content: 'one' },
        { role: 'user', content: 'two' },
      ],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected success')
    }

    expect(result.value.messages.map((message) => message.content)).toEqual(['three', 'one', 'two'])
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result.value)).toBe(true)
    expect(Object.isFrozen(result.value.messages)).toBe(true)
    expect(Object.isFrozen(result.value.messages[0])).toBe(true)
  })

  test('normalizes OpenAI chat tool-call transcripts into safe text messages', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      tools: Object.freeze([Object.freeze({ type: 'function', function: Object.freeze({ name: 'exec_command' }) })]),
      tool_choice: 'auto',
      parallel_tool_calls: true,
      messages: Object.freeze([
        Object.freeze({ role: 'user', content: 'Check the workspace.' }),
        Object.freeze({
          role: 'assistant',
          content: null,
          tool_calls: Object.freeze([
            Object.freeze({
              id: ' call_123 ',
              type: 'function',
              function: Object.freeze({ name: ' exec_command ', arguments: ' { "cmd": "pwd" } ' }),
            }),
          ]),
        }),
        Object.freeze({ role: 'tool', tool_call_id: ' call_123 ', content: ' /Users/leo/everyones-api ' }),
      ]),
    })

    expect(result).toEqual({
      ok: true,
      value: {
        model: 'gpt-4o-mini',
        stream: false,
        toolConfig: {
          tools: [{ type: 'function', function: { name: 'exec_command' } }],
          toolChoice: 'auto',
          parallelToolCalls: true,
        },
        messages: [
          { role: 'user', content: 'Check the workspace.' },
          { role: 'assistant', content: 'Tool call exec_command (call_123):\n{ "cmd": "pwd" }' },
          { role: 'user', content: 'Tool result call_123:\n/Users/leo/everyones-api' },
        ],
      },
    })
  })

  test('preserves supported OpenAI chat tool config as frozen JSON for upstream routing', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      stream: true,
      tools: [
        {
          type: 'function',
          function: {
            name: 'exec_command',
            description: 'Run a read-only command.',
            parameters: {
              type: 'object',
              properties: { cmd: { type: 'string' } },
              required: ['cmd'],
              additionalProperties: false,
            },
            strict: true,
          },
        },
      ],
      tool_choice: { type: 'function', function: { name: 'exec_command' } },
      parallel_tool_calls: false,
      messages: [{ role: 'user', content: 'pwd' }],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected success')
    }

    expect(result.value.toolConfig).toEqual({
      tools: [
        {
          type: 'function',
          function: {
            name: 'exec_command',
            description: 'Run a read-only command.',
            parameters: {
              type: 'object',
              properties: { cmd: { type: 'string' } },
              required: ['cmd'],
              additionalProperties: false,
            },
            strict: true,
          },
        },
      ],
      toolChoice: { type: 'function', function: { name: 'exec_command' } },
      parallelToolCalls: false,
    })
    expect(Object.isFrozen(result.value.toolConfig)).toBe(true)
    expect(Object.isFrozen(result.value.toolConfig?.tools)).toBe(true)
    expect(Object.isFrozen(result.value.toolConfig?.tools?.[0])).toBe(true)
  })

  test('accepts Claude Code sized tool descriptions under the bounded tool config limits', () => {
    const longDescription = 'Workflow orchestration guidance. '.repeat(650).trim()

    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-5.5',
      stream: true,
      tools: [
        {
          type: 'function',
          function: {
            name: 'Workflow',
            description: longDescription,
            parameters: {
              type: 'object',
              additionalProperties: false,
              properties: {
                objective: { type: 'string', description: 'Task objective.' },
                max_turns: { type: 'number', description: 'Maximum number of turns.' },
              },
              required: ['objective'],
            },
          },
        },
      ],
      messages: [{ role: 'user', content: 'run the workflow' }],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error('expected long Claude Code tool description to normalize')
    }

    expect(result.value.toolConfig?.tools?.[0]).toEqual({
      type: 'function',
      function: {
        name: 'Workflow',
        description: longDescription,
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            objective: { type: 'string', description: 'Task objective.' },
            max_turns: { type: 'number', description: 'Maximum number of turns.' },
          },
          required: ['objective'],
        },
      },
    })
  })

  test.each([
    [null, 'gateway_chat_completions_body_not_object'],
    [undefined, 'gateway_chat_completions_body_not_object'],
    ['text', 'gateway_chat_completions_body_not_object'],
    [[], 'gateway_chat_completions_body_not_object'],
  ])('rejects non-object body: %o', (body, errorCode) => {
    const result = normalizeGatewayChatCompletionsRequest(body)

    expect(result).toEqual({ ok: false, errorCode })
  })

  test('rejects missing, non-string, blank, and overlong model', () => {
    const overlongModel = 'm'.repeat(GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH + 1)
    const invalidBodies = [
      { messages: [{ role: 'user', content: 'hello' }] },
      { model: 123, messages: [{ role: 'user', content: 'hello' }] },
      { model: '   ', messages: [{ role: 'user', content: 'hello' }] },
      { model: overlongModel, messages: [{ role: 'user', content: 'hello' }] },
    ]

    const expectedCodes = [
      'gateway_chat_completions_model_missing',
      'gateway_chat_completions_model_not_string',
      'gateway_chat_completions_model_blank',
      'gateway_chat_completions_model_too_long',
    ]

    const results = invalidBodies.map((body) => normalizeGatewayChatCompletionsRequest(body))

    expect(results).toEqual(expectedCodes.map((errorCode) => ({ ok: false, errorCode })))
  })

  test('rejects missing, non-array, empty, and overlong messages arrays', () => {
    const overlongMessages = Array.from({ length: GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES + 1 }, () => ({
      role: 'user',
      content: 'hello',
    }))

    const invalidBodies = [
      { model: 'gpt-4o-mini' },
      { model: 'gpt-4o-mini', messages: 'x' },
      { model: 'gpt-4o-mini', messages: [] },
      { model: 'gpt-4o-mini', messages: overlongMessages },
    ]

    const expectedCodes = [
      'gateway_chat_completions_messages_missing',
      'gateway_chat_completions_messages_not_array',
      'gateway_chat_completions_messages_empty',
      'gateway_chat_completions_messages_too_many',
    ]

    const results = invalidBodies.map((body) => normalizeGatewayChatCompletionsRequest(body))

    expect(results).toEqual(expectedCodes.map((errorCode) => ({ ok: false, errorCode })))
  })

  test('rejects invalid message role and content variants', () => {
    const overlongContent = 'x'.repeat(GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH + 1)

    const cases: Array<{ body: unknown; errorCode: GatewayChatCompletionsParseErrorCode }> = [
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'tool', content: 'hello' }] },
        errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 7 }] },
        errorCode: 'gateway_chat_completions_message_content_not_string',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: false }] },
        errorCode: 'gateway_chat_completions_message_content_not_string',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: null }] },
        errorCode: 'gateway_chat_completions_message_content_not_string',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: '   ' }] },
        errorCode: 'gateway_chat_completions_message_content_blank',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: overlongContent }] },
        errorCode: 'gateway_chat_completions_message_content_too_long',
      },
      {
        body: { model: 'gpt-4o-mini', messages: [null] },
        errorCode: 'gateway_chat_completions_message_not_object',
      },
    ]

    for (const entry of cases) {
      const result = normalizeGatewayChatCompletionsRequest(entry.body)
      expect(result).toEqual({ ok: false, errorCode: entry.errorCode })
    }
  })

  test.each([
    {
      description: 'text-part array content',
      content: Object.freeze([Object.freeze({ type: 'text', text: 'hello' })]),
    },
    {
      description: 'image_url part array content',
      content: Object.freeze([Object.freeze({ type: 'image_url', image_url: Object.freeze({ url: 'https://example.com/image.png' }) })]),
    },
    {
      description: 'empty array content',
      content: Object.freeze([]),
    },
    {
      description: 'object content',
      content: Object.freeze({ type: 'text', text: 'hello' }),
    },
  ])('rejects unsupported multimodal message content shape: $description', ({ content }) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content }],
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_multimodal_content',
    })
  })

  test('accepts exact max boundaries for model length, content length, and messages count', () => {
    const modelAtMax = 'm'.repeat(GATEWAY_CHAT_COMPLETIONS_MAX_MODEL_LENGTH)
    const contentAtMax = 'c'.repeat(GATEWAY_CHAT_COMPLETIONS_MAX_TEXT_LENGTH)
    const messagesAtMax = Array.from({ length: GATEWAY_CHAT_COMPLETIONS_MAX_MESSAGES }, () => ({
      role: 'user' as const,
      content: contentAtMax,
    }))

    const result = normalizeGatewayChatCompletionsRequest({
      model: modelAtMax,
      messages: messagesAtMax,
    })

    expect(result.ok).toBe(true)
  })

  test('rejects inherited model and messages properties on request body', () => {
    const inheritedBody = Object.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
    }) as unknown

    const result = normalizeGatewayChatCompletionsRequest(inheritedBody)

    expect(result).toEqual({ ok: false, errorCode: 'gateway_chat_completions_body_not_object' })
  })

  test('rejects inherited role and content properties on message objects', () => {
    const inheritedMessage = Object.create({ role: 'user', content: 'hello' })

    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [inheritedMessage],
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_chat_completions_message_not_object' })
  })

  test('rejects non-boolean stream when provided', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      stream: 'true',
      messages: [{ role: 'user', content: 'hello' }],
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_chat_completions_stream_not_boolean' })
  })

  test.each([
    ['functions', Object.freeze([Object.freeze({ name: 'x' })])],
    ['function_call', 'auto'],
  ])('rejects unsupported legacy top-level OpenAI function field: %s', (unsupportedKey, unsupportedValue) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      [unsupportedKey]: unsupportedValue,
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions',
    })
  })

  test.each([
    ['empty tools', Object.freeze([])],
    ['non-function tool type', Object.freeze([Object.freeze({ type: 'web_search', function: Object.freeze({ name: 'search' }) })])],
    ['unsafe function name', Object.freeze([Object.freeze({ type: 'function', function: Object.freeze({ name: ' exec_command ' }) })])],
    [
      'overlong description',
      Object.freeze([
        Object.freeze({
          type: 'function',
          function: Object.freeze({
            name: 'exec_command',
            description: 'x'.repeat(GATEWAY_CHAT_COMPLETIONS_MAX_TOOL_DESCRIPTION_LENGTH + 1),
          }),
        }),
      ]),
    ],
    ['non-json parameters', Object.freeze([Object.freeze({ type: 'function', function: Object.freeze({ name: 'exec_command', parameters: Number.NaN }) })])],
    ['invalid strict flag', Object.freeze([Object.freeze({ type: 'function', function: Object.freeze({ name: 'exec_command', strict: 'yes' }) })])],
  ])('rejects unsupported OpenAI chat tools shape: %s', (_name, tools) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      tools,
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions',
    })
  })

  test.each([
    ['invalid literal', 'manual'],
    ['unsafe named tool choice', Object.freeze({ type: 'function', function: Object.freeze({ name: 'bad name' }) })],
    ['non-object function choice', Object.freeze({ type: 'function', function: 'exec_command' })],
  ])('rejects unsupported OpenAI chat tool_choice shape: %s', (_name, toolChoice) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [{ type: 'function', function: { name: 'exec_command' } }],
      tool_choice: toolChoice,
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions',
    })
  })

  test.each([
    Object.freeze({ response_format: Object.freeze({ type: 'json_object' }) }),
    Object.freeze({
      response_format: Object.freeze({
        type: 'json_schema',
        json_schema: Object.freeze({ name: 'x', schema: Object.freeze({}) }),
      }),
    }),
    Object.freeze({ response_format: 'json_object' }),
    Object.freeze({ response_format: null }),
  ])('rejects unsupported top-level response_format shape: %p', ({ response_format }) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      response_format,
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_response_format',
    })
  })

  test.each([
    ['temperature', 0.7],
    ['max_tokens', 128],
    ['top_p', 0.9],
    ['stop', Object.freeze(['\n'])],
    ['n', 2],
    ['user', 'user-123'],
    ['metadata', Object.freeze({ trace_id: 'abc' })],
    ['logprobs', true],
    ['top_logprobs', 3],
    ['logit_bias', Object.freeze({ '42': 100 })],
    ['stream_options', Object.freeze({ include_usage: true })],
    ['parallel_tool_calls', 'yes'],
  ])('rejects unsupported unknown top-level field: %s', (unsupportedKey, unsupportedValue) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      [unsupportedKey]: unsupportedValue,
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_top_level_field',
    })
  })

  test('keeps specific parse-code precedence for tools and response_format over unknown-field rejection', () => {
    const withTools = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
      tools: [{ type: 'function', function: { name: 'x' } }],
    })

    const withResponseFormat = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
      response_format: { type: 'json_object' },
    })

    expect(withTools).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_top_level_field',
    })
    expect(withResponseFormat).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_response_format',
    })
  })

  test.each([
    ['function_call', Object.freeze({ name: 'x', arguments: '{}' })],
    ['name', 'legacy-function-name'],
  ])('rejects unsupported legacy message-level OpenAI function field: %s', (unsupportedKey, unsupportedValue) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'user',
          content: 'hello',
          [unsupportedKey]: unsupportedValue,
        },
      ],
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_openai_tools_or_functions',
    })
  })

  test.each([
    ['metadata', Object.freeze({ trace_id: 'abc' })],
    ['refusal', 'cannot comply'],
    ['audio', Object.freeze({ voice: 'alloy' })],
    ['annotations', Object.freeze([])],
    ['extra', Object.freeze({ any: true })],
  ])('rejects unsupported unknown message-level field: %s', (unsupportedKey, unsupportedValue) => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'user',
          content: 'hello',
          [unsupportedKey]: unsupportedValue,
        },
      ],
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_message_field',
    })
  })

  test('rejects message objects with own symbol-keyed fields as unsupported message field', () => {
    const extraKey = Symbol('extra')
    const message = {
      role: 'user',
      content: 'hello',
      [extraKey]: true,
    }

    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [message],
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_message_field',
    })
  })

  test('keeps message-level OpenAI tool parse precedence over unsupported unknown message fields', () => {
    const result = normalizeGatewayChatCompletionsRequest({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'user',
          content: 'hello',
          metadata: { trace_id: 'abc' },
          tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'x', arguments: '{}' } }],
        },
      ],
    })

    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_chat_completions_unsupported_message_field',
    })
  })
})
