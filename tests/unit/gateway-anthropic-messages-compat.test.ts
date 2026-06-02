import { describe, expect, test } from 'vitest'

import {
  createAnthropicMessageResponseFromChatCompletion,
  createAnthropicMessageSseEventsFromOpenAiSse,
  createChatCompletionRequestFromAnthropicMessagesRequest,
  normalizeGatewayAnthropicMessagesRequest,
} from '@/modules/gateway/gateway-anthropic-messages-compat'
import { normalizeGatewayChatCompletionsRequest } from '@/modules/gateway/gateway-chat-completions-request-contract'

describe('gateway anthropic messages compatibility', () => {
  test('normalizes minimal non-stream Anthropic Messages input into chat completion semantics', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: ' claude-3-5-sonnet ',
        messages: Object.freeze([
          Object.freeze({ role: 'user', content: ' Say hello. ' }),
          Object.freeze({ role: 'assistant', content: ' Hello. ' }),
        ]),
        stream: false,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([
            Object.freeze({ role: 'user', content: 'Say hello.' }),
            Object.freeze({ role: 'assistant', content: 'Hello.' }),
          ]),
          stream: false,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected messages request to normalize')
    }

    const chatRequest = createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)

    expect(chatRequest).toEqual(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        stream: false,
        messages: Object.freeze([
          Object.freeze({ role: 'user', content: 'Say hello.' }),
          Object.freeze({ role: 'assistant', content: 'Hello.' }),
        ]),
      }),
    )
    expect(JSON.stringify(chatRequest)).not.toContain('max_tokens')
    expect(Object.isFrozen(chatRequest)).toBe(true)
  })

  test('accepts common non-stream Anthropic fields used by Messages clients', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        system: ' You are a concise assistant. ',
        max_tokens: 64,
        temperature: 0.4,
        messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        stream: false,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: 'You are a concise assistant.',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: false,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected messages request to normalize')
    }

    expect(createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        stream: false,
        messages: Object.freeze([
          Object.freeze({ role: 'system', content: 'You are a concise assistant.' }),
          Object.freeze({ role: 'user', content: 'hi' }),
        ]),
      }),
    )
  })

  test('accepts text-only Anthropic content blocks used by SDK clients', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Say hello. ' }),
              Object.freeze({ type: 'text', text: ' Then stop. ' }),
            ]),
          }),
        ]),
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Say hello.\nThen stop.' })]),
          stream: false,
        }),
      }),
    )
  })

  test('normalizes Claude Code text fallback requests while preserving safe local tool metadata', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        system: Object.freeze([
          Object.freeze({ type: 'text', text: ' x-anthropic-billing-header: cc_version=2.1.158 ' }),
          Object.freeze({ type: 'text', text: ` ${'system guidance '.repeat(900)} ` }),
        ]),
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Reply with exactly: gateway-ok ' }),
              Object.freeze({ type: 'text', text: ' No extra words. ' }),
            ]),
          }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            name: 'Bash',
            description: 'execute shell commands',
            input_schema: Object.freeze({ type: 'object' }),
          }),
        ]),
        metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
        max_tokens: 1024,
        thinking: Object.freeze({ type: 'adaptive' }),
        context_management: Object.freeze({ edits: Object.freeze([Object.freeze({ type: 'clear_thinking_20251015', keep: 'all' })]) }),
        output_config: Object.freeze({ effort: 'high' }),
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          system: `x-anthropic-billing-header: cc_version=2.1.158\n${'system guidance '.repeat(900).trim()}`,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Reply with exactly: gateway-ok\nNo extra words.' })]),
          stream: true,
          toolConfig: Object.freeze({
            tools: Object.freeze([
              Object.freeze({
                type: 'function',
                function: Object.freeze({
                  name: 'Bash',
                  description: 'execute shell commands',
                  parameters: Object.freeze({ type: 'object' }),
                }),
              }),
            ]),
          }),
        }),
      }),
    )
  })

  test('normalizes cc-switch Claude Code request envelopes with temperature and large tool schemas', () => {
    const largeTools = Object.freeze(
      Array.from({ length: 24 }, (_value, index) =>
        Object.freeze({
          name: `Tool_${index}`,
          description: `Claude Code tool ${index} ${'schema detail '.repeat(90)}`,
          input_schema: Object.freeze({
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            additionalProperties: false,
            properties: Object.freeze({
              command: Object.freeze({ type: 'string', description: 'Command to execute.' }),
              timeout: Object.freeze({ type: 'number', description: 'Timeout in milliseconds.' }),
              run_in_background: Object.freeze({ type: 'boolean', description: 'Run asynchronously.' }),
            }),
            required: Object.freeze(['command']),
          }),
        })),
    )

    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        system: Object.freeze([
          Object.freeze({ type: 'text', text: ' Claude Code system prompt. ' }),
          Object.freeze({ type: 'text', text: ' x-anthropic-billing-header: cc_version=2.1.159 ' }),
          Object.freeze({ type: 'text', text: ' Use concise responses. ' }),
        ]),
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Reply exactly: cc-switch-route-ok ' }),
              Object.freeze({ type: 'text', text: ' No extra words. ' }),
            ]),
          }),
          Object.freeze({
            role: 'system',
            content: ' cwd=/Users/leo/.codex/worktrees/5b74/everyones-api\nplatform=darwin ',
          }),
        ]),
        tools: largeTools,
        metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
        max_tokens: 32_000,
        thinking: Object.freeze({ type: 'adaptive' }),
        context_management: Object.freeze({ edits: Object.freeze([]) }),
        output_config: Object.freeze({ effort: 'high' }),
        temperature: 0,
        stream: true,
      }),
    )

    expect(normalized.ok).toBe(true)
    if (!normalized.ok) {
      throw new Error('expected cc-switch request to normalize')
    }

    const chatRequest = createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)

    expect(chatRequest.model).toBe('gpt-5.5')
    expect(chatRequest.stream).toBe(true)
    expect(chatRequest.messages).toEqual(
      Object.freeze([
        Object.freeze({
          role: 'system',
          content: 'Claude Code system prompt.\nx-anthropic-billing-header: cc_version=2.1.159\nUse concise responses.',
        }),
        Object.freeze({ role: 'user', content: 'Reply exactly: cc-switch-route-ok\nNo extra words.' }),
        Object.freeze({ role: 'system', content: 'cwd=/Users/leo/.codex/worktrees/5b74/everyones-api\nplatform=darwin' }),
      ]),
    )
    const serializedChatRequest = JSON.stringify(chatRequest)

    expect((chatRequest as typeof chatRequest & { tools: readonly unknown[] }).tools).toHaveLength(24)
    expect(serializedChatRequest).not.toContain('temperature')
    expect(serializedChatRequest).not.toContain('metadata')
  })

  test('accepts Claude Code 2.1.160 tool descriptions that exceed the old 2KB per-tool limit', () => {
    const workflowDescription = 'Workflow orchestration guidance. '.repeat(650).trim()
    const agentDescription = 'Agent dispatch instructions. '.repeat(120).trim()
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'claude-opus-4-8',
        system: Object.freeze([
          Object.freeze({ type: 'text', text: ' Claude Code system prompt. ' }),
          Object.freeze({ type: 'text', text: ' x-anthropic-billing-header: cc_version=2.1.160 ' }),
          Object.freeze({ type: 'text', text: ' Use concise responses. ' }),
        ]),
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Reply exactly: current-cli-ok ' }),
              Object.freeze({ type: 'text', text: ' No extra words. ' }),
            ]),
          }),
          Object.freeze({
            role: 'system',
            content: ' cwd=/Users/leo/.codex/worktrees/5b74/everyones-api\nshell=bash ',
          }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            name: 'Agent',
            description: agentDescription,
            input_schema: Object.freeze({
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              additionalProperties: false,
              properties: Object.freeze({
                prompt: Object.freeze({ type: 'string', description: 'Task prompt.' }),
              }),
              required: Object.freeze(['prompt']),
            }),
          }),
          Object.freeze({
            name: 'Workflow',
            description: workflowDescription,
            input_schema: Object.freeze({
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              additionalProperties: false,
              properties: Object.freeze({
                objective: Object.freeze({ type: 'string', description: 'Task objective.' }),
                max_turns: Object.freeze({ type: 'number', description: 'Maximum number of turns.' }),
              }),
              required: Object.freeze(['objective']),
            }),
          }),
        ]),
        metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
        max_tokens: 32_000,
        thinking: Object.freeze({ type: 'adaptive' }),
        context_management: Object.freeze({ edits: Object.freeze([]) }),
        output_config: Object.freeze({ effort: 'high' }),
        stream: true,
      }),
    )

    expect(normalized.ok).toBe(true)
    if (!normalized.ok) {
      throw new Error('expected current Claude Code request to normalize')
    }

    const chatRequest = createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)
    const chatResult = normalizeGatewayChatCompletionsRequest(chatRequest)

    expect(chatResult.ok).toBe(true)
    expect(chatRequest).toEqual(
      Object.freeze({
        model: 'claude-opus-4-8',
        stream: true,
        messages: Object.freeze([
          Object.freeze({
            role: 'system',
            content: 'Claude Code system prompt.\nx-anthropic-billing-header: cc_version=2.1.160\nUse concise responses.',
          }),
          Object.freeze({ role: 'user', content: 'Reply exactly: current-cli-ok\nNo extra words.' }),
          Object.freeze({ role: 'system', content: 'cwd=/Users/leo/.codex/worktrees/5b74/everyones-api\nshell=bash' }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            function: Object.freeze({
              name: 'Agent',
              description: agentDescription,
              parameters: Object.freeze({
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                additionalProperties: false,
                properties: Object.freeze({
                  prompt: Object.freeze({ type: 'string', description: 'Task prompt.' }),
                }),
                required: Object.freeze(['prompt']),
              }),
            }),
          }),
          Object.freeze({
            type: 'function',
            function: Object.freeze({
              name: 'Workflow',
              description: workflowDescription,
              parameters: Object.freeze({
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                additionalProperties: false,
                properties: Object.freeze({
                  objective: Object.freeze({ type: 'string', description: 'Task objective.' }),
                  max_turns: Object.freeze({ type: 'number', description: 'Maximum number of turns.' }),
                }),
                required: Object.freeze(['objective']),
              }),
            }),
          }),
        ]),
      }),
    )
  })

  test('maps Anthropic tool declarations into OpenAI function tool config', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
        tools: Object.freeze([
          Object.freeze({
            name: 'Bash',
            description: 'execute shell commands',
            input_schema: Object.freeze({
              type: 'object',
              properties: Object.freeze({
                command: Object.freeze({ type: 'string' }),
              }),
              required: Object.freeze(['command']),
              additionalProperties: false,
            }),
          }),
        ]),
        tool_choice: Object.freeze({ type: 'tool', name: 'Bash' }),
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          system: null,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
          stream: true,
          toolConfig: Object.freeze({
            tools: Object.freeze([
              Object.freeze({
                type: 'function',
                function: Object.freeze({
                  name: 'Bash',
                  description: 'execute shell commands',
                  parameters: Object.freeze({
                    type: 'object',
                    properties: Object.freeze({
                      command: Object.freeze({ type: 'string' }),
                    }),
                    required: Object.freeze(['command']),
                    additionalProperties: false,
                  }),
                }),
              }),
            ]),
            toolChoice: Object.freeze({ type: 'function', function: Object.freeze({ name: 'Bash' }) }),
          }),
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected messages request to normalize')
    }

    expect(createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        stream: true,
        messages: Object.freeze([Object.freeze({ role: 'user', content: 'Use Bash.' })]),
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            function: Object.freeze({
              name: 'Bash',
              description: 'execute shell commands',
              parameters: Object.freeze({
                type: 'object',
                properties: Object.freeze({
                  command: Object.freeze({ type: 'string' }),
                }),
                required: Object.freeze(['command']),
                additionalProperties: false,
              }),
            }),
          }),
        ]),
        tool_choice: Object.freeze({ type: 'function', function: Object.freeze({ name: 'Bash' }) }),
      }),
    )
  })

  test('normalizes Claude Code dynamic system messages embedded in the transcript', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'gpt-5.5',
        system: Object.freeze([
          Object.freeze({ type: 'text', text: ' Static Claude Code system prompt. ' }),
        ]),
        messages: Object.freeze([
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Reply with exactly: gateway-ok ' }),
              Object.freeze({ type: 'text', text: ' No extra words. ' }),
            ]),
          }),
          Object.freeze({
            role: 'system',
            content: ' cwd=/Users/leo/project\nplatform=darwin ',
          }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            name: 'Bash',
            description: 'execute shell commands',
            input_schema: Object.freeze({ type: 'object' }),
          }),
        ]),
        metadata: Object.freeze({ user_id: 'safe-client-metadata' }),
        max_tokens: 32_000,
        thinking: Object.freeze({ type: 'enabled' }),
        context_management: Object.freeze({ edits: Object.freeze([]) }),
        output_config: Object.freeze({ effort: 'high' }),
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'gpt-5.5',
          system: 'Static Claude Code system prompt.',
          messages: Object.freeze([
            Object.freeze({ role: 'user', content: 'Reply with exactly: gateway-ok\nNo extra words.' }),
            Object.freeze({ role: 'system', content: 'cwd=/Users/leo/project\nplatform=darwin' }),
          ]),
          stream: true,
          toolConfig: Object.freeze({
            tools: Object.freeze([
              Object.freeze({
                type: 'function',
                function: Object.freeze({
                  name: 'Bash',
                  description: 'execute shell commands',
                  parameters: Object.freeze({ type: 'object' }),
                }),
              }),
            ]),
          }),
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected messages request to normalize')
    }

    expect(createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'gpt-5.5',
        stream: true,
        messages: Object.freeze([
          Object.freeze({ role: 'system', content: 'Static Claude Code system prompt.' }),
          Object.freeze({ role: 'user', content: 'Reply with exactly: gateway-ok\nNo extra words.' }),
          Object.freeze({ role: 'system', content: 'cwd=/Users/leo/project\nplatform=darwin' }),
        ]),
        tools: Object.freeze([
          Object.freeze({
            type: 'function',
            function: Object.freeze({
              name: 'Bash',
              description: 'execute shell commands',
              parameters: Object.freeze({ type: 'object' }),
            }),
          }),
        ]),
      }),
    )
  })

  test('normalizes Anthropic tool result blocks from client tool loops', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        messages: Object.freeze([
          Object.freeze({
            role: 'assistant',
            content: Object.freeze([
              Object.freeze({
                type: 'tool_use',
                id: ' toolu_123 ',
                name: 'Bash',
                input: Object.freeze({ command: 'pwd' }),
              }),
            ]),
          }),
          Object.freeze({
            role: 'user',
            content: Object.freeze([
              Object.freeze({ type: 'text', text: ' Here is the result. ' }),
              Object.freeze({ type: 'tool_result', tool_use_id: ' toolu_123 ', content: ' /tmp/project ' }),
              Object.freeze({
                type: 'tool_result',
                tool_use_id: ' toolu_456 ',
                content: Object.freeze([
                  Object.freeze({ type: 'text', text: ' line 1 ' }),
                  Object.freeze({ type: 'text', text: ' line 2 ' }),
                ]),
              }),
            ]),
          }),
        ]),
        stream: false,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([
            Object.freeze({
              role: 'assistant',
              content: 'Tool call Bash (toolu_123):\n{"command":"pwd"}',
            }),
            Object.freeze({
              role: 'user',
              content: 'Here is the result.\nTool result toolu_123:\n/tmp/project\nTool result toolu_456:\nline 1\nline 2',
            }),
          ]),
          stream: false,
        }),
      }),
    )
  })

  test('normalizes streaming Anthropic Messages input and converts OpenAI SSE to Anthropic SSE events', () => {
    const normalized = normalizeGatewayAnthropicMessagesRequest(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        stream: true,
      }),
    )

    expect(normalized).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: true,
        }),
      }),
    )

    if (!normalized.ok) {
      throw new Error('expected messages request to normalize')
    }

    expect(createChatCompletionRequestFromAnthropicMessagesRequest(normalized.value)).toEqual(
      Object.freeze({
        model: 'claude-3-5-sonnet',
        stream: true,
        messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
      }),
    )

    const events = createAnthropicMessageSseEventsFromOpenAiSse(
      Object.freeze({
        id: 'msg_test_123',
        model: 'claude-3-5-sonnet',
        openAiSseBody: [
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"he"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"content":"llo"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
      }),
    )

    expect(events.map((event) => event.match(/^event: ([^\n]+)/)?.[1])).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    expect(events.join('')).toContain('"type":"text_delta","text":"he"')
    expect(events.join('')).toContain('"type":"text_delta","text":"llo"')
    expect(events.join('')).not.toContain('chat.completion.chunk')
  })

  test('converts streaming OpenAI tool calls into Anthropic tool_use SSE events', () => {
    const events = createAnthropicMessageSseEventsFromOpenAiSse(
      Object.freeze({
        id: 'msg_test_tool',
        model: 'gpt-5.5',
        openAiSseBody: [
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_123","type":"function","function":{"name":"Bash","arguments":"{\\"command\\":\\""}}]},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"pwd\\"}"}}]},"finish_reason":null}]}\n\n',
          'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
      }),
    )

    expect(events.map((event) => event.match(/^event: ([^\n]+)/)?.[1])).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    expect(events.join('')).toContain('"type":"tool_use","id":"call_123","name":"Bash","input":{}')
    expect(events.join('')).toContain('"type":"input_json_delta","partial_json":"{\\"command\\":\\""')
    expect(events.join('')).toContain('"type":"input_json_delta","partial_json":"pwd\\"}"')
    expect(events.join('')).toContain('"stop_reason":"tool_use"')
    expect(events.join('')).not.toContain('chat.completion.chunk')
  })

  test('rejects unsupported Anthropic Messages shapes before chat mapping', () => {
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({ model: 'claude-3-5-sonnet', messages: Object.freeze([]) }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_messages_empty' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: 'true',
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_stream_not_boolean' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          system: 'You are helpful.',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        }),
      ),
    ).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: 'You are helpful.',
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: false,
        }),
      }),
    )
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          tools: Object.freeze([]),
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        }),
      ),
    ).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: false,
        }),
      }),
    )
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([
            Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'image', source: Object.freeze({}) })]) }),
          ]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_unsupported_content_shape' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: Object.freeze([Object.freeze({ type: 'tool_use', id: 'toolu_123', name: 'Bash', input: Object.freeze({ command: 'pwd' }) })]),
            }),
          ]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_use_invalid' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([
            Object.freeze({
              role: 'user',
              content: Object.freeze([Object.freeze({ type: 'tool_result', tool_use_id: ' ', content: 'result' })]),
            }),
          ]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_tool_result_invalid' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          messages: Object.freeze([Object.freeze({ role: 'developer', content: 'hi' })]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_message_role_invalid' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          max_tokens: 64,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        }),
      ),
    ).toEqual(
      Object.freeze({
        ok: true,
        value: Object.freeze({
          model: 'claude-3-5-sonnet',
          system: null,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
          stream: false,
        }),
      }),
    )
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          max_tokens: 0,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_max_tokens_invalid' }))
    expect(
      normalizeGatewayAnthropicMessagesRequest(
        Object.freeze({
          model: 'claude-3-5-sonnet',
          temperature: 2,
          messages: Object.freeze([Object.freeze({ role: 'user', content: 'hi' })]),
        }),
      ),
    ).toEqual(Object.freeze({ ok: false, errorCode: 'gateway_anthropic_messages_temperature_invalid' }))
  })

  test('formats chat completion output as sanitized Anthropic Messages JSON', () => {
    const response = createAnthropicMessageResponseFromChatCompletion(
      Object.freeze({
        id: 'msg_test_123',
        chatCompletion: Object.freeze({
          id: 'chatcmpl_auth-id_should_not_escape',
          object: 'chat.completion' as const,
          created: 1_700_000_000,
          model: 'claude-3-5-sonnet',
          choices: Object.freeze([
            Object.freeze({
              index: 0,
              message: Object.freeze({ role: 'assistant' as const, content: 'hello world' }),
              finish_reason: 'stop',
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
        id: 'msg_test_123',
        type: 'message',
        role: 'assistant',
        model: 'claude-3-5-sonnet',
        content: Object.freeze([
          Object.freeze({
            type: 'text',
            text: 'hello world',
          }),
        ]),
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: Object.freeze({
          input_tokens: 3,
          output_tokens: 2,
        }),
      }),
    )
    expect(JSON.stringify(response)).not.toContain('chatcmpl_auth-id_should_not_escape')
  })

  test('formats chat completion tool calls as Anthropic tool_use JSON', () => {
    const response = createAnthropicMessageResponseFromChatCompletion(
      Object.freeze({
        id: 'msg_test_tool',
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
                    id: 'call_123',
                    type: 'function' as const,
                    function: Object.freeze({ name: 'Bash', arguments: '{"command":"pwd"}' }),
                  }),
                ]),
              }),
              finish_reason: 'tool_calls',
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
        id: 'msg_test_tool',
        type: 'message',
        role: 'assistant',
        model: 'gpt-5.5',
        content: Object.freeze([
          Object.freeze({
            type: 'tool_use',
            id: 'call_123',
            name: 'Bash',
            input: Object.freeze({ command: 'pwd' }),
          }),
        ]),
        stop_reason: 'tool_use',
        stop_sequence: null,
        usage: Object.freeze({
          input_tokens: 3,
          output_tokens: 2,
        }),
      }),
    )
    expect(JSON.stringify(response)).not.toContain('auth-id')
  })
})
