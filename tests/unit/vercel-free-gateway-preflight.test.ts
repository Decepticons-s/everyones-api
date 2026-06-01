import { describe, expect, test, vi } from 'vitest'

import {
  runVercelFreeGatewayPreflight,
  serializeVercelFreeGatewayPreflightResult,
  type VercelFreeGatewayPreflightCommandRunner,
} from '../../scripts/vercel-free-gateway-preflight'

type FetchStub = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Promise<Response>

const requiredEnvList = [
  'DATABASE_URL',
  'KV_URL',
  'AUTH_SESSION_SECRET',
  'APP_ORIGIN',
  'BUYER_API_KEY_TRUSTED_ORIGINS',
  'CPA_ROUTER_BASE_URL',
  'CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED',
  'CPA_ROUTER_INTERNAL_BEARER_TOKEN',
  'ADMIN_EMAIL',
  'ADMIN_PASSWORD',
  'ADMIN_TRIGGER_TOKEN',
  'DEV_BUYER_BOOTSTRAP_ENABLED',
]

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('vercel free gateway preflight', () => {
  test('reports missing Vercel storage and env names without leaking raw command output', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return 'DATABASE_URL Encrypted Production secret-database-url\nKV_URL Encrypted Production secret-redis-url'
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return '> No marketplace installations found. secret-installation-token'
      }

      if (command === 'vercel' && args.join(' ') === 'integration list') {
        return '> No resources found. secret-resource-token'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'https://gateway.example.com/api/health') {
        return jsonResponse({ status: 'ok' })
      }
      if (url === 'https://gateway.example.com/api/ready') {
        return jsonResponse({ status: 'degraded' }, 503)
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: { GATEWAY_ORIGIN: 'https://gateway.example.com' },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })
    const serialized = serializeVercelFreeGatewayPreflightResult(result)

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'blocked',
      missing: expect.arrayContaining(['AUTH_SESSION_SECRET', 'CPA_ROUTER_BASE_URL']),
      redisSatisfiedBy: 'KV_URL',
    })
    expect(result.checks).toContainEqual({
      name: 'vercel-marketplace-storage',
      status: 'blocked',
      missing: ['Neon', 'Upstash'],
    })
    expect(result.checks).toContainEqual({
      name: 'gateway-readiness',
      status: 'blocked',
      httpStatus: 503,
      publicStatus: 'degraded',
    })
    expect(serialized).not.toContain('secret-database-url')
    expect(serialized).not.toContain('secret-redis-url')
    expect(serialized).not.toContain('secret-installation-token')
    expect(serialized).not.toContain('secret-resource-token')
  })

  test('detects marketplace storage from project resource list when installations output omits product names', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return [
          'Installation                   Integration                   Owner',
          'icfg_upstash                   oac_hidden_upstash_id         team_id',
          'icfg_neon                      oac_hidden_neon_id            team_id',
        ].join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration list') {
        return [
          'Name                          Status             Product                  Integration        Projects',
          'everyones-api-redis           Available          Upstash for Redis        upstash-kv         everyones-api',
          'everyones-api-postgres        Available          Neon                     neon               everyones-api',
        ].join('\n')
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      readVercelEnvSnapshot: async () => Object.freeze({
        presentNames: new Set(requiredEnvList),
        emptyNames: new Set<string>(),
      }),
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.checks).toContainEqual({
      name: 'vercel-marketplace-storage',
      status: 'ok',
      missing: [],
    })
  })

  test('passes when Vercel env, marketplace storage, gateway, and CPA tunnel checks are ready', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'https://gateway.example.com/api/health') {
        return jsonResponse({ status: 'ok' })
      }
      if (url === 'https://gateway.example.com/api/ready') {
        return jsonResponse({ status: 'ready' })
      }
      if (url === 'https://cpa.example.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.example.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://cpa.example.com/v1/chat/completions') {
        return jsonResponse({ error: 'not_found' }, 404)
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {
        GATEWAY_ORIGIN: 'https://gateway.example.com/',
        CPA_ROUTER_BASE_URL: 'https://cpa.example.com/',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('ready')
    expect(result.nextSteps).toContain('Run npm run gateway:smoke with a funded buyer key.')
    expect(result.checks).toContainEqual({
      name: 'cpa-router-protected-endpoints',
      status: 'ok',
      httpStatus: 401,
    })
    expect(result.checks).toContainEqual({
      name: 'cpa-router-public-inference',
      status: 'ok',
      httpStatus: 404,
    })
  })

  test('blocks when a public CPA router URL exposes raw inference routes', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'https://gateway.example.com/api/health') {
        return jsonResponse({ status: 'ok' })
      }
      if (url === 'https://gateway.example.com/api/ready') {
        return jsonResponse({ status: 'ready' })
      }
      if (url === 'https://cpa.example.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://cpa.example.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://cpa.example.com/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'bypassed' } }] })
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {
        GATEWAY_ORIGIN: 'https://gateway.example.com',
        CPA_ROUTER_BASE_URL: 'https://cpa.example.com',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'cpa-router-public-inference',
      status: 'blocked',
      httpStatus: 200,
    })
    expect(result.nextSteps).toContain('Restrict the public CPA router tunnel so raw /v1 inference routes are not reachable without the marketplace gateway.')
  })

  test('blocks a Cloudflare quick tunnel unless temporary acceptance is explicit', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'https://gateway.example.com/api/health') {
        return jsonResponse({ status: 'ok' })
      }
      if (url === 'https://gateway.example.com/api/ready') {
        return jsonResponse({ status: 'ready' })
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/v1/chat/completions') {
        return jsonResponse({ error: 'not_found' }, 404)
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {
        GATEWAY_ORIGIN: 'https://gateway.example.com',
        CPA_ROUTER_BASE_URL: 'https://temporary-acceptance.trycloudflare.com',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'cpa-router-tunnel-durability',
      status: 'blocked',
      mode: 'cloudflare-quick',
    })
    expect(result.nextSteps).toContain(
      'Replace the Cloudflare quick tunnel with a named/durable tunnel, or set CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED=true only for a temporary acceptance smoke.',
    )
  })

  test('allows a Cloudflare quick tunnel for explicit temporary acceptance smoke', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })
    const fetchMock = vi.fn<FetchStub>(async (input) => {
      const url = input.toString()
      if (url === 'https://gateway.example.com/api/health') {
        return jsonResponse({ status: 'ok' })
      }
      if (url === 'https://gateway.example.com/api/ready') {
        return jsonResponse({ status: 'ready' })
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/health') {
        return jsonResponse({ ok: true, service: 'cpa-router' })
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/supplier-accounts/refresh-health') {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url === 'https://temporary-acceptance.trycloudflare.com/v1/chat/completions') {
        return jsonResponse({ error: 'not_found' }, 404)
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {
        GATEWAY_ORIGIN: 'https://gateway.example.com',
        CPA_ROUTER_BASE_URL: 'https://temporary-acceptance.trycloudflare.com',
        CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED: 'true',
      },
      runCommand,
      fetch: fetchMock as typeof fetch,
    })

    expect(result.status).toBe('ready')
    expect(result.checks).toContainEqual({
      name: 'cpa-router-tunnel-durability',
      status: 'ok',
      mode: 'cloudflare-quick-acceptance',
    })
  })

  test('blocks when neither REDIS_URL nor KV_URL appears in Vercel env names', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.filter((name) => name !== 'KV_URL').join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'blocked',
      missing: ['REDIS_URL or KV_URL'],
      redisSatisfiedBy: null,
    })
  })

  test('blocks when a required Vercel env name exists but is empty in the pulled production env snapshot', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      readVercelEnvSnapshot: async () => Object.freeze({
        presentNames: new Set(requiredEnvList),
        emptyNames: new Set(['CPA_ROUTER_BASE_URL']),
      }),
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.status).toBe('blocked')
    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'blocked',
      missing: ['CPA_ROUTER_BASE_URL'],
      redisSatisfiedBy: 'KV_URL',
    })
  })

  test('does not treat a partial pulled env snapshot as authoritative for env presence', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      readVercelEnvSnapshot: async () => Object.freeze({
        presentNames: new Set(['CPA_ROUTER_BASE_URL']),
        emptyNames: new Set<string>(),
      }),
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'ok',
      missing: [],
      redisSatisfiedBy: 'KV_URL',
    })
  })

  test('does not treat encrypted Vercel env values as empty when env pull redacts them', async () => {
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        return requiredEnvList.map((name) => `${name} Encrypted Production 1m ago`).join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      readVercelEnvSnapshot: async () => Object.freeze({
        presentNames: new Set(requiredEnvList),
        emptyNames: new Set(requiredEnvList),
      }),
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'ok',
      missing: [],
      redisSatisfiedBy: 'KV_URL',
    })
  })

  test('runs Vercel CLI env listing before pulling a production env snapshot', async () => {
    let snapshotStarted = false
    const runCommand = vi.fn<VercelFreeGatewayPreflightCommandRunner>(async (command, args) => {
      if (command === 'vercel' && args.join(' ') === 'env ls') {
        await Promise.resolve()
        return snapshotStarted ? '' : requiredEnvList.join('\n')
      }

      if (command === 'vercel' && args.join(' ') === 'integration installations') {
        return 'Neon\nUpstash'
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runVercelFreeGatewayPreflight({
      env: {},
      runCommand,
      readVercelEnvSnapshot: async () => {
        snapshotStarted = true
        return null
      },
      fetch: vi.fn<FetchStub>() as typeof fetch,
    })

    expect(result.checks).toContainEqual({
      name: 'vercel-env',
      status: 'ok',
      missing: [],
      redisSatisfiedBy: 'KV_URL',
    })
  })
})
