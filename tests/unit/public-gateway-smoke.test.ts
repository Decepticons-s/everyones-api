import { describe, expect, test, vi } from 'vitest'

import {
  readPublicGatewaySmokeEnv,
  runPublicGatewaySmoke,
  sanitizePublicGatewaySmokeError,
  serializePublicGatewaySmokeResult,
} from '../../scripts/public-gateway-smoke'

const baseSmokeEnv = Object.freeze({
  BUYER_BASE_URL: 'https://gateway.example.com/api/v1/',
  BUYER_API_KEY: 'eak_sensitive_buyer_key_for_test',
  SMOKE_MODEL: 'gpt-5.5',
})

type FetchStub = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Promise<Response>

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function sseResponse(events: readonly string[], status = 200): Response {
  return new Response(events.join(''), {
    status,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  })
}

describe('public gateway smoke script', () => {
  test('reads required buyer base URL, API key, and model without leaking the key in serialized output', async () => {
    const env = readPublicGatewaySmokeEnv(baseSmokeEnv)
    let chatRequestCount = 0
    let responsesRequestCount = 0
    let messagesRequestCount = 0
    const fetchMock = vi.fn<FetchStub>(async (input, init) => {
      const url = input.toString()

      if (url === 'https://gateway.example.com/api/v1/models') {
        expect(init?.headers).toEqual(expect.objectContaining({ authorization: `Bearer ${baseSmokeEnv.BUYER_API_KEY}` }))
        return jsonResponse({ object: 'list', data: [{ id: 'gpt-5.5', object: 'model' }] })
      }

      if (url === 'https://gateway.example.com/api/v1/chat/completions') {
        chatRequestCount += 1
        expect(init?.method).toBe('POST')
        expect(init?.headers).toEqual(expect.objectContaining({ authorization: `Bearer ${baseSmokeEnv.BUYER_API_KEY}` }))

        const body = JSON.parse(init?.body as string)

        if (chatRequestCount === 1) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            messages: [{ role: 'user', content: 'Reply with one short sentence.' }],
            stream: false,
          })
          return jsonResponse({
            choices: [{ message: { content: 'Gateway smoke passed.' } }],
          })
        }

        if (chatRequestCount === 2) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            tools: [{ type: 'function', function: expect.objectContaining({ name: 'exec_command' }) }],
            tool_choice: 'auto',
            parallel_tool_calls: true,
            stream: false,
          })
          expect(body.messages).toEqual([
            { role: 'user', content: 'Use the transcript and reply with exactly: chat-tool-transcript-ok' },
            {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'call_smoke_pwd', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' } }],
            },
            { role: 'tool', tool_call_id: 'call_smoke_pwd', content: '/tmp/everyones-api-smoke' },
            { role: 'user', content: 'Now answer exactly with the requested text.' },
          ])
          return jsonResponse({
            choices: [{ message: { content: 'chat-tool-transcript-ok' } }],
          })
        }

        if (chatRequestCount === 3) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            tools: [{ type: 'function', function: expect.objectContaining({ name: 'exec_command' }) }],
            tool_choice: { type: 'function', function: { name: 'exec_command' } },
            parallel_tool_calls: false,
            messages: [{ role: 'user', content: 'Use the exec_command tool with cmd set to pwd.' }],
            stream: false,
          })
          return jsonResponse({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [{ id: 'call_smoke_output', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          })
        }

        expect(body).toMatchObject({
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'Reply with one short sentence.' }],
          stream: true,
        })
        expect(init?.headers).toEqual(expect.objectContaining({ accept: 'text/event-stream' }))
        return sseResponse([
          'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"content":"stream ok"},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      }

      if (url === 'https://gateway.example.com/api/v1/responses') {
        responsesRequestCount += 1
        expect(init?.method).toBe('POST')
        expect(init?.headers).toEqual(
          expect.objectContaining({
            authorization: `Bearer ${baseSmokeEnv.BUYER_API_KEY}`,
            'content-type': 'application/json',
          }),
        )

        const body = JSON.parse(init?.body as string)

        if (responsesRequestCount === 2) {
          expect(body).toEqual({
            model: 'gpt-5.5',
            instructions: 'You are a concise smoke-test assistant.',
            input: [
              {
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: 'Reply with one short sentence.' }],
              },
            ],
            stream: true,
          })
          expect(init?.headers).toEqual(expect.objectContaining({ accept: 'text/event-stream' }))
          return sseResponse([
            'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"in_progress","model":"gpt-5.5","output":[]},"sequence_number":1}\n\n',
            'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg_test","type":"message","status":"in_progress","role":"assistant","content":[]},"sequence_number":2}\n\n',
            'event: response.content_part.added\ndata: {"type":"response.content_part.added","item_id":"msg_test","output_index":0,"content_index":0,"part":{"type":"output_text","text":"","annotations":[]},"sequence_number":3}\n\n',
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"msg_test","output_index":0,"content_index":0,"delta":"stream responses ok","sequence_number":4}\n\n',
            'event: response.output_text.done\ndata: {"type":"response.output_text.done","item_id":"msg_test","output_index":0,"content_index":0,"text":"stream responses ok","sequence_number":5}\n\n',
            'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"completed","model":"gpt-5.5","output":[],"output_text":"stream responses ok"},"sequence_number":6}\n\n',
          ])
        }

        if (responsesRequestCount === 3) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Use the exec_command tool with cmd set to pwd.' }] }],
            tools: [{ type: 'function', name: 'exec_command' }],
            tool_choice: 'required',
            parallel_tool_calls: false,
            stream: false,
          })
          return jsonResponse({
            id: 'resp_test',
            object: 'response',
            created_at: 1780260000,
            status: 'completed',
            model: 'gpt-5.5',
            output: [
              {
                id: 'fc_call_smoke_output',
                type: 'function_call',
                status: 'completed',
                call_id: 'call_smoke_output',
                name: 'exec_command',
                arguments: '{"cmd":"pwd"}',
              },
            ],
            output_text: '',
            usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
          })
        }

        if (responsesRequestCount === 4) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            tools: [{ type: 'function', name: 'exec_command' }],
            tool_choice: 'required',
            parallel_tool_calls: false,
            stream: true,
          })
          return sseResponse([
            'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"in_progress","model":"gpt-5.5","output":[]},"sequence_number":1}\n\n',
            'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_call_smoke","type":"function_call","status":"in_progress","call_id":"call_smoke","name":"exec_command","arguments":""},"sequence_number":2}\n\n',
            'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_call_smoke","output_index":0,"delta":"{\\"cmd\\":\\"pwd\\"}","sequence_number":3}\n\n',
            'event: response.function_call_arguments.done\ndata: {"type":"response.function_call_arguments.done","item_id":"fc_call_smoke","output_index":0,"arguments":"{\\"cmd\\":\\"pwd\\"}","sequence_number":4}\n\n',
            'event: response.output_item.done\ndata: {"type":"response.output_item.done","output_index":0,"item":{"id":"fc_call_smoke","type":"function_call","status":"completed","call_id":"call_smoke","name":"exec_command","arguments":"{\\"cmd\\":\\"pwd\\"}"},"sequence_number":5}\n\n',
            'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"completed","model":"gpt-5.5","output":[],"output_text":""},"sequence_number":6}\n\n',
          ])
        }

        expect(body).toEqual({
          model: 'gpt-5.5',
          instructions: 'You are a concise smoke-test assistant.',
          input: [
            {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text: 'Reply with one short sentence.' }],
            },
          ],
          stream: false,
        })

        return jsonResponse({
          id: 'resp_test',
          object: 'response',
          created_at: 1780260000,
          status: 'completed',
          model: 'gpt-5.5',
          output: [
            {
              id: 'msg_test',
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Responses smoke passed.', annotations: [] }],
            },
          ],
          output_text: 'Responses smoke passed.',
          usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
        })
      }

      if (url === 'https://gateway.example.com/api/v1/messages' || url === 'https://gateway.example.com/api/v1/v1/messages') {
        expect(init?.method).toBe('POST')
        expect(init?.headers).toEqual(expect.objectContaining({ 'x-api-key': baseSmokeEnv.BUYER_API_KEY }))
        const body = JSON.parse(init?.body as string)
        if (url === 'https://gateway.example.com/api/v1/v1/messages') {
          expect(body).toEqual({
            model: 'gpt-5.5',
            system: [{ type: 'text', text: 'You are a concise smoke-test assistant.' }],
            max_tokens: 64,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with one short sentence.' }] }],
            stream: false,
          })
          return jsonResponse({
            type: 'message',
            role: 'assistant',
            model: 'gpt-5.5',
            content: [{ type: 'text', text: 'Alias smoke passed.' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 3, output_tokens: 4 },
          })
        }

        if (Array.isArray(body.tools)) {
          expect(body).toMatchObject({
            model: 'gpt-5.5',
            system: 'You are a concise smoke-test assistant.',
            max_tokens: 64,
            tools: [{ name: 'exec_command', input_schema: expect.objectContaining({ type: 'object' }) }],
            tool_choice: { type: 'tool', name: 'exec_command' },
            messages: [{ role: 'user', content: 'Use the exec_command tool with cmd set to pwd.' }],
          })
          if (body.stream === true) {
            return sseResponse([
              'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test","type":"message","role":"assistant","content":[],"model":"gpt-5.5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
              'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_smoke","name":"exec_command","input":{}}}\n\n',
              'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"cmd\\":\\"pwd\\"}"}}\n\n',
              'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
              'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":0}}\n\n',
              'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ])
          }
          expect(body.stream).toBe(false)
          return jsonResponse({
            type: 'message',
            role: 'assistant',
            model: 'gpt-5.5',
            content: [{ type: 'tool_use', id: 'call_smoke', name: 'exec_command', input: { cmd: 'pwd' } }],
            stop_reason: 'tool_use',
            stop_sequence: null,
            usage: { input_tokens: 3, output_tokens: 4 },
          })
        }

        messagesRequestCount += 1
        expect(body).toEqual({
          model: 'gpt-5.5',
          system: 'You are a concise smoke-test assistant.',
          max_tokens: 64,
          messages: [{ role: 'user', content: 'Reply with one short sentence.' }],
          stream: messagesRequestCount === 2,
        })

        if (messagesRequestCount === 2) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test","type":"message","role":"assistant","content":[],"model":"gpt-5.5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"stream messages ok"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":0}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ])
        }

        return jsonResponse({
          type: 'message',
          role: 'assistant',
          model: 'gpt-5.5',
          content: [{ type: 'text', text: 'Anthropic smoke passed.' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 3, output_tokens: 4 },
        })
      }

      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runPublicGatewaySmoke({ env, fetch: fetchMock as typeof fetch })
    const serialized = serializePublicGatewaySmokeResult(result)

    expect(result.status).toBe('ok')
    expect(result.checks).toEqual([
      { name: 'gateway-models', status: 'ok', modelCount: 1, smokeModelListed: true },
      { name: 'gateway-chat-completions', status: 'ok', contentLength: 21 },
      { name: 'gateway-chat-completions-tool-transcript', status: 'ok', contentLength: 23, matchedExpectedText: true },
      { name: 'gateway-chat-completions-tool-output', status: 'ok', toolName: 'exec_command', argumentLength: 13 },
      { name: 'gateway-chat-completions-stream', status: 'ok', eventCount: 4, contentLength: 9 },
      { name: 'gateway-responses', status: 'ok', contentLength: 23 },
      { name: 'gateway-responses-stream', status: 'ok', eventCount: 6, contentLength: 19 },
      { name: 'gateway-responses-tool-call', status: 'ok', toolName: 'exec_command', argumentLength: 13 },
      { name: 'gateway-responses-tool-call-stream', status: 'ok', eventCount: 6, partialJsonLength: 13 },
      { name: 'gateway-anthropic-messages', status: 'ok', contentLength: 23 },
      { name: 'gateway-anthropic-messages-v1-alias', status: 'ok', contentLength: 19 },
      { name: 'gateway-anthropic-messages-tool-use', status: 'ok', toolName: 'exec_command', inputKeyCount: 1 },
      { name: 'gateway-anthropic-messages-stream', status: 'ok', eventCount: 6, contentLength: 18 },
      { name: 'gateway-anthropic-messages-tool-use-stream', status: 'ok', eventCount: 6, partialJsonLength: 13 },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(14)
    expect(serialized).not.toContain(baseSmokeEnv.BUYER_API_KEY)
  })

  test('optionally verifies cpa-router tunnel health and bearer-protected endpoints', async () => {
    const env = readPublicGatewaySmokeEnv({
      ...baseSmokeEnv,
      CPA_ROUTER_BASE_URL: 'https://cpa-router.example.com/',
    })
    const fetchMock = vi.fn<FetchStub>(async (input, init) => {
      const url = input.toString()

      if (url === 'https://cpa-router.example.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }

      if (url === 'https://cpa-router.example.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }

      if (url === 'https://cpa-router.example.com/v1/chat/completions') {
        return jsonResponse({ error: 'not_found' }, 404)
      }

      if (url === 'https://gateway.example.com/api/v1/models') {
        return jsonResponse({ object: 'list', data: [{ id: 'gpt-5.5', object: 'model' }] })
      }

      if (url === 'https://gateway.example.com/api/v1/chat/completions') {
        const body = JSON.parse(init?.body as string)
        if (body.tool_choice === 'auto') {
          return jsonResponse({ choices: [{ message: { content: 'chat-tool-transcript-ok' } }] })
        }
        if (body.tool_choice?.function?.name === 'exec_command') {
          return jsonResponse({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [{ id: 'call_smoke_output', type: 'function', function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          })
        }
        if (body.stream === true) {
          return sseResponse([
            'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":null}]}\r\n\r\n',
            'data: [DONE]\r\n\r\n',
          ])
        }
        return jsonResponse({ choices: [{ message: { content: 'ok' } }] })
      }

      if (url === 'https://gateway.example.com/api/v1/responses') {
        const body = JSON.parse(init?.body as string)
        if (Array.isArray(body.tools)) {
          if (body.stream === true) {
            return sseResponse([
              'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_call_smoke","type":"function_call","status":"in_progress","call_id":"call_smoke","name":"exec_command","arguments":""},"sequence_number":1}\r\n\r\n',
              'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_call_smoke","output_index":0,"delta":"{\\"cmd\\":\\"pwd\\"}","sequence_number":2}\r\n\r\n',
              'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"completed","model":"gpt-5.5","output":[],"output_text":""},"sequence_number":3}\r\n\r\n',
            ])
          }
          return jsonResponse({
            object: 'response',
            status: 'completed',
            output_text: '',
            output: [{ type: 'function_call', name: 'exec_command', arguments: '{"cmd":"pwd"}' }],
          })
        }
        if (body.stream === true) {
          return sseResponse([
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"msg_test","output_index":0,"content_index":0,"delta":"ok","sequence_number":1}\r\n\r\n',
            'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_test","object":"response","created_at":1780260000,"status":"completed","model":"gpt-5.5","output":[],"output_text":"ok"},"sequence_number":2}\r\n\r\n',
          ])
        }
        return jsonResponse({
          object: 'response',
          status: 'completed',
          output_text: 'ok',
          output: [],
        })
      }

      if (url === 'https://gateway.example.com/api/v1/messages') {
        const body = JSON.parse(init?.body as string)
        if (Array.isArray(body.tools)) {
          if (body.stream === true) {
            return sseResponse([
              'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test","type":"message","role":"assistant","content":[],"model":"gpt-5.5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
              'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_smoke","name":"exec_command","input":{}}}\n\n',
              'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"cmd\\":\\"pwd\\"}"}}\n\n',
              'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
              'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":0}}\n\n',
              'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ])
          }
          return jsonResponse({
            type: 'message',
            role: 'assistant',
            model: 'gpt-5.5',
            content: [{ type: 'tool_use', id: 'call_smoke', name: 'exec_command', input: { cmd: 'pwd' } }],
            stop_reason: 'tool_use',
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          })
        }
        if (body.stream === true) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test","type":"message","role":"assistant","content":[],"model":"gpt-5.5","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":0}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ])
        }
        return jsonResponse({
          type: 'message',
          role: 'assistant',
          model: 'gpt-5.5',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        })
      }

      if (url === 'https://gateway.example.com/api/v1/v1/messages') {
        return jsonResponse({
          type: 'message',
          role: 'assistant',
          model: 'gpt-5.5',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        })
      }

      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runPublicGatewaySmoke({ env, fetch: fetchMock as typeof fetch })

    expect(result.checks.slice(0, 3)).toEqual([
      { name: 'cpa-router-health', status: 'ok' },
      { name: 'cpa-router-protected-endpoints', status: 'ok' },
      { name: 'cpa-router-public-inference', status: 'ok' },
    ])
  })

  test('fails when the public CPA router URL exposes raw inference routes', async () => {
    const env = readPublicGatewaySmokeEnv({
      ...baseSmokeEnv,
      CPA_ROUTER_BASE_URL: 'https://cpa-router.example.com/',
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()

      if (url === 'https://cpa-router.example.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }

      if (url === 'https://cpa-router.example.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }

      if (url === 'https://cpa-router.example.com/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'bypassed' } }] })
      }

      throw new Error(`unexpected URL ${url}`)
    })

    await expect(runPublicGatewaySmoke({ env, fetch: fetchMock as typeof fetch })).rejects.toThrow(
      /CPA router public inference smoke expected HTTP 401 or 404/,
    )
  })

  test('rejects unsafe buyer base URLs before sending requests', () => {
    expect(() =>
      readPublicGatewaySmokeEnv({
        ...baseSmokeEnv,
        BUYER_BASE_URL: 'https://user:pass@gateway.example.com/api/v1',
      }),
    ).toThrow(/BUYER_BASE_URL must not include credentials, query, or hash/)
  })

  test('rejects buyer base URLs without the public API prefix', () => {
    expect(() =>
      readPublicGatewaySmokeEnv({
        ...baseSmokeEnv,
        BUYER_BASE_URL: 'https://gateway.example.com',
      }),
    ).toThrow(/BUYER_BASE_URL must include the API prefix/)
  })

  test('redacts sensitive text from unexpected errors', () => {
    const error = sanitizePublicGatewaySmokeError(
      new Error(`failed with ${baseSmokeEnv.BUYER_API_KEY} and Authorization: Bearer ${baseSmokeEnv.BUYER_API_KEY}`),
      [baseSmokeEnv.BUYER_API_KEY],
    )

    expect(error.message).toContain('[REDACTED]')
    expect(error.message).not.toContain(baseSmokeEnv.BUYER_API_KEY)
    expect(error.message).not.toMatch(/Authorization/i)
  })
})
