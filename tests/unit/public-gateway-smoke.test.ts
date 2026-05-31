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

describe('public gateway smoke script', () => {
  test('reads required buyer base URL, API key, and model without leaking the key in serialized output', async () => {
    const env = readPublicGatewaySmokeEnv(baseSmokeEnv)
    const fetchMock = vi.fn<FetchStub>(async (input, init) => {
      const url = input.toString()

      if (url === 'https://gateway.example.com/api/v1/models') {
        expect(init?.headers).toEqual(expect.objectContaining({ authorization: `Bearer ${baseSmokeEnv.BUYER_API_KEY}` }))
        return jsonResponse({ object: 'list', data: [{ id: 'gpt-5.5', object: 'model' }] })
      }

      if (url === 'https://gateway.example.com/api/v1/chat/completions') {
        expect(init?.method).toBe('POST')
        expect(init?.headers).toEqual(expect.objectContaining({ authorization: `Bearer ${baseSmokeEnv.BUYER_API_KEY}` }))
        expect(JSON.parse(init?.body as string)).toEqual({
          model: 'gpt-5.5',
          messages: [{ role: 'user', content: 'Reply with one short sentence.' }],
          stream: false,
        })
        return jsonResponse({
          choices: [{ message: { content: 'Gateway smoke passed.' } }],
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
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(serialized).not.toContain(baseSmokeEnv.BUYER_API_KEY)
  })

  test('optionally verifies cpa-router tunnel health and bearer-protected endpoints', async () => {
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

      if (url === 'https://gateway.example.com/api/v1/models') {
        return jsonResponse({ object: 'list', data: [{ id: 'gpt-5.5', object: 'model' }] })
      }

      if (url === 'https://gateway.example.com/api/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'ok' } }] })
      }

      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runPublicGatewaySmoke({ env, fetch: fetchMock as typeof fetch })

    expect(result.checks.slice(0, 2)).toEqual([
      { name: 'cpa-router-health', status: 'ok' },
      { name: 'cpa-router-protected-endpoints', status: 'ok' },
    ])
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
