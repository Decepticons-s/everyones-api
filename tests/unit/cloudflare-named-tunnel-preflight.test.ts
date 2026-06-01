import { describe, expect, test, vi } from 'vitest'

import {
  runCloudflareNamedTunnelPreflight,
  serializeCloudflareNamedTunnelPreflightResult,
  type CloudflareNamedTunnelPreflightCommandRunner,
} from '../../scripts/cloudflare-named-tunnel-preflight'

type FetchStub = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Promise<Response>

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('cloudflare named tunnel preflight', () => {
  test('blocks with a login next step when cloudflared lacks an origin certificate', async () => {
    const runCommand = vi.fn<CloudflareNamedTunnelPreflightCommandRunner>(async (command, args) => {
      if (command === 'cloudflared' && args.join(' ') === '--version') {
        return 'cloudflared version 2026.3.0'
      }
      if (command === 'cloudflared' && args.join(' ') === 'tunnel list') {
        throw new Error('Cannot determine default origin certificate path. No file cert.pem in ~/.cloudflared. secret-origin-cert-path')
      }
      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'http://127.0.0.1:8080/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runCloudflareNamedTunnelPreflight({
      env: {},
      runCommand,
      fetch: fetchMock as typeof fetch,
    })
    const serialized = serializeCloudflareNamedTunnelPreflightResult(result)

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'cloudflared-auth',
      status: 'blocked',
      reason: 'missing-origin-cert',
    })
    expect(result.checks).toContainEqual({
      name: 'cpa-router-local-health',
      status: 'ok',
      httpStatus: 200,
    })
    expect(result.nextSteps).toContain('Run cloudflared tunnel login in a browser session for the Cloudflare account that owns the tunnel hostname.')
    expect(serialized).not.toContain('secret-origin-cert-path')
  })

  test('detects an existing named tunnel and public hostname', async () => {
    const runCommand = vi.fn<CloudflareNamedTunnelPreflightCommandRunner>(async (command, args) => {
      if (command === 'cloudflared' && args.join(' ') === '--version') {
        return 'cloudflared version 2026.3.0'
      }
      if (command === 'cloudflared' && args.join(' ') === 'tunnel list') {
        return [
          'ID                                   NAME                         CREATED              CONNECTIONS',
          '11111111-1111-4111-8111-111111111111 everyones-api-cpa-router    2026-06-01T09:00:00Z 1xiad01',
        ].join('\n')
      }
      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'http://127.0.0.1:8080/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.7787888.xyz/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.7787888.xyz/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://cpa.7787888.xyz/v1/chat/completions') {
        return jsonResponse({ error: 'not_found' }, 404)
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runCloudflareNamedTunnelPreflight({
      env: {
        CPA_ROUTER_NAMED_TUNNEL_NAME: 'everyones-api-cpa-router',
        CPA_ROUTER_NAMED_TUNNEL_HOSTNAME: 'cpa.7787888.xyz',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('ready')
    expect(result.checks).toContainEqual({
      name: 'named-tunnel',
      status: 'ok',
      tunnelName: 'everyones-api-cpa-router',
    })
    expect(result.checks).toContainEqual({
      name: 'named-tunnel-public-health',
      status: 'ok',
      httpStatus: 200,
    })
    expect(result.checks).toContainEqual({
      name: 'named-tunnel-protected-endpoints',
      status: 'ok',
      httpStatus: 401,
    })
    expect(result.checks).toContainEqual({
      name: 'named-tunnel-public-inference',
      status: 'ok',
      httpStatus: 404,
    })
  })

  test('blocks when a public named tunnel exposes raw inference routes', async () => {
    const runCommand = vi.fn<CloudflareNamedTunnelPreflightCommandRunner>(async (command, args) => {
      if (command === 'cloudflared' && args.join(' ') === '--version') {
        return 'cloudflared version 2026.3.0'
      }
      if (command === 'cloudflared' && args.join(' ') === 'tunnel list') {
        return '11111111-1111-4111-8111-111111111111 everyones-api-cpa-router'
      }
      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'http://127.0.0.1:8080/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.7787888.xyz/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.7787888.xyz/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://cpa.7787888.xyz/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'bypassed' } }] })
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runCloudflareNamedTunnelPreflight({
      env: {
        CPA_ROUTER_NAMED_TUNNEL_NAME: 'everyones-api-cpa-router',
        CPA_ROUTER_NAMED_TUNNEL_HOSTNAME: 'cpa.7787888.xyz',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'named-tunnel-public-inference',
      status: 'blocked',
      httpStatus: 200,
    })
    expect(result.nextSteps).toContain('Restrict Cloudflare Tunnel ingress so the public hostname cannot reach raw CPA /v1 inference routes.')
  })

  test('blocks when the requested named tunnel is absent from the account', async () => {
    const runCommand = vi.fn<CloudflareNamedTunnelPreflightCommandRunner>(async (command, args) => {
      if (command === 'cloudflared' && args.join(' ') === '--version') {
        return 'cloudflared version 2026.3.0'
      }
      if (command === 'cloudflared' && args.join(' ') === 'tunnel list') {
        return 'other-tunnel'
      }
      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runCloudflareNamedTunnelPreflight({
      env: { CPA_ROUTER_NAMED_TUNNEL_NAME: 'everyones-api-cpa-router' },
      runCommand,
      fetch: vi.fn<FetchStub>(async () => jsonResponse({ ok: true, service: 'cpa-router' })) as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'named-tunnel',
      status: 'blocked',
      tunnelName: 'everyones-api-cpa-router',
    })
    expect(result.nextSteps).toContain('Create the named tunnel: cloudflared tunnel create everyones-api-cpa-router.')
  })
})
