import { describe, expect, test } from 'vitest'

import { loadConfig } from '@/config/env'

const baseEnv = Object.freeze({
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/everyones_api',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SESSION_SECRET: 'a'.repeat(32),
})
const baseEnvWithoutRedisUrl = Object.freeze({
  DATABASE_URL: baseEnv.DATABASE_URL,
  AUTH_SESSION_SECRET: baseEnv.AUTH_SESSION_SECRET,
})

const sidecarEnv = Object.freeze({
  ...baseEnv,
  NODE_ENV: 'test' as const,
  CLIPROXY_SIDECAR_BASE_URL: 'http://127.0.0.1:4010',
  CLIPROXY_SIDECAR_TIMEOUT_MS: '250',
  CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth',
})

describe('environment config', () => {
  test('loads required values into an immutable config object', () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: 'test',
    })

    expect(config.databaseUrl).toBe('postgres://postgres:postgres@localhost:5432/everyones_api')
    expect(config.redisUrl).toBe('redis://localhost:6379')
    expect(Object.isFrozen(config)).toBe(true)
  })

  test('uses Vercel Upstash KV_URL as the Redis URL fallback', () => {
    const config = loadConfig({
      ...baseEnvWithoutRedisUrl,
      KV_URL: 'rediss://synthetic-upstash.example.com:6379',
      NODE_ENV: 'production',
    })

    expect(config.redisUrl).toBe('rediss://synthetic-upstash.example.com:6379')
  })

  test('prefers explicit REDIS_URL over Vercel Upstash KV_URL', () => {
    const config = loadConfig({
      ...baseEnv,
      KV_URL: 'rediss://synthetic-upstash.example.com:6379',
      NODE_ENV: 'production',
    })

    expect(config.redisUrl).toBe('redis://localhost:6379')
  })

  test('fails fast when neither REDIS_URL nor Vercel Upstash KV_URL is configured', () => {
    expect(() =>
      loadConfig({
        ...baseEnvWithoutRedisUrl,
        NODE_ENV: 'production',
      }),
    ).toThrow(/REDIS_URL or KV_URL/)
  })

  test('loads validated CLIProxy sidecar config when present', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth,https://connect2.example.com:8443/connect',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://127.0.0.1:4010',
      timeoutMs: 250,
      authorizationUrlAllowlist: [
        { protocol: 'https:', hostname: 'connect.example.com', pathPrefix: '/oauth' },
        { protocol: 'https:', hostname: 'connect2.example.com', port: '8443', pathPrefix: '/connect' },
      ],
    })
  })

  test('includes synthetic sidecar bearer token when env var is set', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-sidecar-bearer-token',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth,https://connect2.example.com:8443/connect',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://127.0.0.1:4010',
      timeoutMs: 250,
      bearerToken: 'synthetic-sidecar-bearer-token',
      authorizationUrlAllowlist: [
        { protocol: 'https:', hostname: 'connect.example.com', pathPrefix: '/oauth' },
        { protocol: 'https:', hostname: 'connect2.example.com', port: '8443', pathPrefix: '/connect' },
      ],
    })
  })

  test('trims surrounding whitespace for synthetic sidecar bearer token', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_SIDECAR_BEARER_TOKEN: '  synthetic-sidecar-bearer-token  ',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth,https://connect2.example.com:8443/connect',
    })

    expect(config.cliproxySidecar?.bearerToken).toBe('synthetic-sidecar-bearer-token')
  })

  test('fails fast when synthetic sidecar bearer token is whitespace only', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_SIDECAR_BEARER_TOKEN: '   ',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when synthetic sidecar bearer token contains CR/LF characters', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_SIDECAR_BEARER_TOKEN: 'abc\r\nx:y',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('omits sidecar bearer token when env var is unset and preserves existing sidecar parsing', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth,https://connect2.example.com:8443/connect',
    })

    expect(config.cliproxySidecar?.bearerToken).toBeUndefined()
    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://127.0.0.1:4010',
      timeoutMs: 250,
      authorizationUrlAllowlist: [
        { protocol: 'https:', hostname: 'connect.example.com', pathPrefix: '/oauth' },
        { protocol: 'https:', hostname: 'connect2.example.com', port: '8443', pathPrefix: '/connect' },
      ],
    })
  })

  test('fails fast when production sidecar config omits bearer token', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com',
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth',
      }),
    ).toThrow(/Invalid environment configuration/)

    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com',
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth',
      }),
    ).toThrow(/cliproxy sidecar bearer token is required in production/)
  })

  test('loads production sidecar config when bearer token is provided', () => {
    const config = loadConfig({
      ...sidecarEnv,
      NODE_ENV: 'production',
      CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth',
      CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-production-sidecar-bearer-token',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'https://sidecar.example.com',
      timeoutMs: 250,
      bearerToken: 'synthetic-production-sidecar-bearer-token',
      authorizationUrlAllowlist: [{ protocol: 'https:', hostname: 'connect.example.com', pathPrefix: '/oauth' }],
    })
  })

  test('loads cpa-router management and streaming runtime without legacy sidecar config', () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: 'production',
      CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
      CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://cpa-router:8080',
      timeoutMs: 60000,
      managementBaseUrl: 'http://cpa-router:8080',
      managementBearerToken: 'synthetic-cpa-router-token',
      streamingBaseUrl: 'http://cpa-router:8080',
      streamingBearerToken: 'synthetic-cpa-router-token',
      authorizationUrlAllowlist: [
        { protocol: 'https:', hostname: 'auth.openai.com', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'claude.ai', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'accounts.google.com', pathPrefix: '/' },
      ],
    })
  })

  test('loads cpa-router management and streaming runtime while preserving legacy sidecar fallback config', () => {
    const config = loadConfig({
      ...sidecarEnv,
      NODE_ENV: 'production',
      CLIPROXY_SIDECAR_BASE_URL: 'http://sidecar:9090',
      CLIPROXY_SIDECAR_ALLOW_HTTP: 'true',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'http://localhost:9090/auth/callback',
      CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-sidecar-bearer-token',
      CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
      CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://sidecar:9090',
      timeoutMs: 250,
      bearerToken: 'synthetic-sidecar-bearer-token',
      managementBaseUrl: 'http://cpa-router:8080',
      managementBearerToken: 'synthetic-cpa-router-token',
      streamingBaseUrl: 'http://cpa-router:8080',
      streamingBearerToken: 'synthetic-cpa-router-token',
      allowHttp: true,
      authorizationUrlAllowlist: [{ protocol: 'http:', hostname: 'localhost', port: '9090', pathPrefix: '/auth/callback' }],
    })
  })

  test('fails fast when cpa-router runtime omits its internal bearer token', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
      }),
    ).toThrow(/cpa-router internal bearer token is required/)
  })

  test('fails fast when cpa-router base URL targets a public host', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        CPA_ROUTER_BASE_URL: 'https://cpa-router.example.com',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
      }),
    ).toThrow(/cpa-router base URL must target an internal host/)
  })

  test('loads explicit HTTPS cpa-router public tunnel runtime for Vercel gateway deployments', () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: 'production',
      CPA_ROUTER_BASE_URL: 'https://cpa-router.example.com',
      CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
      CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED: 'true',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'https://cpa-router.example.com',
      timeoutMs: 60000,
      managementBaseUrl: 'https://cpa-router.example.com',
      managementBearerToken: 'synthetic-cpa-router-token',
      streamingBaseUrl: 'https://cpa-router.example.com',
      streamingBearerToken: 'synthetic-cpa-router-token',
      authorizationUrlAllowlist: [
        { protocol: 'https:', hostname: 'auth.openai.com', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'claude.ai', pathPrefix: '/' },
        { protocol: 'https:', hostname: 'accounts.google.com', pathPrefix: '/' },
      ],
    })
  })

  test('fails fast when production cpa-router public tunnel uses a Cloudflare quick tunnel by default', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        CPA_ROUTER_BASE_URL: 'https://temporary-acceptance.trycloudflare.com',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
        CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED: 'true',
      }),
    ).toThrow(/cpa-router quick Cloudflare tunnel is only allowed for temporary acceptance/)
  })

  test('loads a production Cloudflare quick tunnel only with the temporary acceptance override', () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: 'production',
      CPA_ROUTER_BASE_URL: 'https://temporary-acceptance.trycloudflare.com',
      CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
      CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED: 'true',
      CPA_ROUTER_QUICK_TUNNEL_ACCEPTANCE_ALLOWED: 'true',
    })

    expect(config.cliproxySidecar?.baseUrl).toBe('https://temporary-acceptance.trycloudflare.com')
  })

  test('fails fast when cpa-router public tunnel opt-in uses HTTP', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        CPA_ROUTER_BASE_URL: 'http://cpa-router.example.com',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
        CPA_ROUTER_PUBLIC_TUNNEL_ALLOWED: 'true',
      }),
    ).toThrow(/cpa-router public tunnel base URL must use HTTPS/)
  })

  test.each([
    'ws://cpa-router:8080',
    'http://user:pass@cpa-router:8080',
    'http://cpa-router:8080/supplier-chat',
    'http://cpa-router:8080?debug=1',
    'http://cpa-router:8080#fragment',
    'http://10.0.0.8:8080',
  ])('fails fast when cpa-router base URL is not the bare internal service endpoint: %s', (baseUrl) => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        CPA_ROUTER_BASE_URL: baseUrl,
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when cpa-router internal bearer token is configured without a streaming base URL', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'test',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'synthetic-cpa-router-token',
      }),
    ).toThrow(/cpa-router base URL is required when internal bearer token is configured/)
  })

  test('loads non-production sidecar config without bearer token', () => {
    const config = loadConfig({
      ...sidecarEnv,
      NODE_ENV: 'test',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com/oauth',
    })

    expect(config.cliproxySidecar).toEqual({
      baseUrl: 'http://127.0.0.1:4010',
      timeoutMs: 250,
      authorizationUrlAllowlist: [{ protocol: 'https:', hostname: 'connect.example.com', pathPrefix: '/oauth' }],
    })
    expect(config.cliproxySidecar?.bearerToken).toBeUndefined()
  })

  test.each(['http://localhost:4010', 'http://127.0.0.1:4010', 'http://[::1]:4010'])(
    'allows local HTTP CLIProxy sidecar base URL outside production: %s',
    (baseUrl) => {
      const config = loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'development',
        CLIPROXY_SIDECAR_BASE_URL: baseUrl,
      })

      expect(config.cliproxySidecar?.baseUrl).toBe(baseUrl)
    },
  )

  test('allows HTTPS non-local CLIProxy sidecar base URL', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com',
    })

    expect(config.cliproxySidecar?.baseUrl).toBe('https://sidecar.example.com')
  })

  test('fails fast when non-production CLIProxy sidecar URL uses non-local HTTP', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_SIDECAR_BASE_URL: 'http://sidecar.example.com',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when production CLIProxy sidecar URL is not HTTPS', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'http://127.0.0.1:4010',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when HTTP sidecar fallback targets a public host even with HTTP explicitly enabled', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'http://sidecar.example.com',
        CLIPROXY_SIDECAR_ALLOW_HTTP: 'true',
        CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-production-sidecar-bearer-token',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when HTTP authorization URL allowlist targets a public host even with HTTP explicitly enabled', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'http://sidecar:9090',
        CLIPROXY_SIDECAR_ALLOW_HTTP: 'true',
        CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-production-sidecar-bearer-token',
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'http://connect.example.com/oauth',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test.each(['http://localhost:9090', 'http://localhost:9090///', 'http://127.0.0.1:9090/', 'http://[::1]:9090/'])(
    'fails fast when HTTP authorization URL allowlist omits a callback path: %s',
    (allowlistEntry) => {
      expect(() =>
        loadConfig({
          ...sidecarEnv,
          NODE_ENV: 'production',
          CLIPROXY_SIDECAR_BASE_URL: 'http://sidecar:9090',
          CLIPROXY_SIDECAR_ALLOW_HTTP: 'true',
          CLIPROXY_SIDECAR_BEARER_TOKEN: 'synthetic-production-sidecar-bearer-token',
          CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: allowlistEntry,
        }),
      ).toThrow(/Invalid environment configuration/)
    },
  )

  test('fails fast when sidecar config is incomplete', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'test',
        CLIPROXY_SIDECAR_BASE_URL: 'http://127.0.0.1:4010',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when authorization URL allowlist is empty', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: ' , ',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test.each(['https://connect.example.com/oauth?state=abc', 'https://connect.example.com/oauth#callback', 'https://user:pass@connect.example.com/oauth'])(
    'fails fast when authorization URL allowlist entry includes disallowed URL parts: %s',
    (allowlistEntry) => {
      expect(() =>
        loadConfig({
          ...sidecarEnv,
          CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: allowlistEntry,
        }),
      ).toThrow(/Invalid environment configuration/)
    },
  )

  test.each([
    'https://connect.example.com/api/management',
    'https://connect.example.com/api/management/oauth/start',
    'https://connect.example.com/management',
    'https://connect.example.com/management/oauth/start',
    'https://connect.example.com/dashboard',
    'https://connect.example.com/dashboard/oauth/start',
    'https://connect.example.com/debug',
    'https://connect.example.com/debug/oauth/start',
    'https://connect.example.com/metrics',
    'https://connect.example.com/metrics/oauth/start',
  ])('fails fast when authorization URL allowlist entry targets blocked path prefixes: %s', (allowlistEntry) => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: allowlistEntry,
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when production authorization URL allowlist includes HTTP', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'production',
        CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com',
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'http://localhost/oauth',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test.each(['http://localhost/oauth', 'http://127.0.0.1/oauth', 'http://[::1]/oauth'])(
    'allows local HTTP authorization URL allowlist outside production: %s',
    (allowlistEntry) => {
      const config = loadConfig({
        ...sidecarEnv,
        NODE_ENV: 'development',
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: allowlistEntry,
      })

      expect(config.cliproxySidecar?.authorizationUrlAllowlist[0]?.protocol).toBe('http:')
    },
  )

  test('canonicalizes explicit default HTTPS allowlist port to omitted port', () => {
    const config = loadConfig({
      ...sidecarEnv,
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'https://connect.example.com:443/oauth',
    })

    expect(config.cliproxySidecar?.authorizationUrlAllowlist[0]).toEqual({
      protocol: 'https:',
      hostname: 'connect.example.com',
      pathPrefix: '/oauth',
    })
    expect(config.cliproxySidecar?.authorizationUrlAllowlist[0]?.port).toBeUndefined()
  })

  test('canonicalizes explicit default local HTTP allowlist port to omitted port outside production', () => {
    const config = loadConfig({
      ...sidecarEnv,
      NODE_ENV: 'development',
      CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'http://localhost:80/connect',
    })

    expect(config.cliproxySidecar?.authorizationUrlAllowlist[0]).toEqual({
      protocol: 'http:',
      hostname: 'localhost',
      pathPrefix: '/connect',
    })
    expect(config.cliproxySidecar?.authorizationUrlAllowlist[0]?.port).toBeUndefined()
  })

  test('fails fast when non-production authorization URL allowlist includes non-local HTTP', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: 'http://connect.example.com/oauth',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when CLIProxy sidecar base URL includes a non-root path', () => {
    expect(() =>
      loadConfig({
        ...sidecarEnv,
        CLIPROXY_SIDECAR_BASE_URL: 'https://sidecar.example.com/sidecar',
      }),
    ).toThrow(/Invalid environment configuration/)
  })

  test('fails fast when required values are missing', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/Invalid environment configuration/)
  })
})
