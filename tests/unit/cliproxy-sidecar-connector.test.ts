import { describe, expect, test, vi } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { ConnectorCompletionNotCompletedError, ConnectorCompletionUnknownError } from '@/modules/connector/supplier-connector'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'

type MockFetchResponse = Readonly<{
  status: number
  body: string
  headers?: Readonly<Record<string, string>>
}>

const sidecarConfig = Object.freeze({
  baseUrl: 'http://127.0.0.1:4010',
  timeoutMs: 50,
  authorizationUrlAllowlist: Object.freeze([
    Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
  ]),
})

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function createTextResponse({ status, body, headers = Object.freeze({}) }: MockFetchResponse): Response {
  return new Response(body, { status, headers })
}

async function collectConnectorEvents(stream: AsyncIterable<unknown>): Promise<readonly unknown[]> {
  const events: unknown[] = []

  for await (const event of stream) {
    events.push(event)
  }

  return Object.freeze(events)
}

function createRepository(overrides: Partial<SupplierRepository> = Object.freeze({})): SupplierRepository {
  const repository: SupplierRepository = {
    assertSupplierUserCanConnect: async () => undefined,
    createConnectorSession: async () =>
      Object.freeze({
        id: 'connector-session-1',
        supplierUserId: 'supplier-user-1',
        provider: 'openai' as const,
        connectorType: 'cliproxy_sidecar' as const,
        connectorSessionRef: 'sidecar-session-1',
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        status: 'pending' as const,
        expiresAt: '2099-01-01T00:15:00.000Z',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
        completionReservationToken: null,
        completionReservedUntil: null,
        completedAt: null,
      }),
    reserveConnectorSession: async () => {
      throw new Error('not_used')
    },
    reserveUnknownConnectorSession: async () => {
      throw new Error('not_used')
    },
    reserveUnknownConnectorSessionById: async () => {
      throw new Error('not_used')
    },
    markConnectorSessionCompletionUnknown: async () => undefined,
    markConnectorSessionCompletionRetryable: async () => undefined,
    failConnectorSession: async () => undefined,
    createGatewayRequest: async () => undefined,
    completeGatewayRequest: async () => undefined,
    setGatewayRequestUpstreamRequestId: async () => undefined,
    failGatewayRequest: async () => undefined,
    abortGatewayRequest: async () => undefined,
    createRouteAttempt: async () => undefined,
    completeRouteAttempt: async () => undefined,
    failRouteAttempt: async () => undefined,
    abortRouteAttempt: async () => undefined,
    appendUsageEvent: async () => undefined,
    listRouteAttemptsByGatewayRequestId: async () => Object.freeze([]),
    listUsageEventsByGatewayRequestId: async () => Object.freeze([]),
    findGatewayRequestBillingAttributionByUpstreamRequestId: async () => null,
    findSupplierAccountByConnectorAccountRef: async () => null,
    markGatewayRequestSupplierPayoutUnmatched: async () => undefined,
    listBuyerPoolAvailability: async () => [],
    getSupplierDashboardSummary: async () => Object.freeze({
      payableBalanceUsdCents: 0,
      earnedLast7dUsdCents: 0,
      platformFeeLast7dUsdCents: 0,
      hostedSessionsLast7d: 0,
      activeAccountCount: 0,
    }),
    findOneRoutableSupplierAccountForTier: async () => null,
    finalizeConnection: async () => {
      throw new Error('not_used')
    },
    findSupplierAccountById: async () => null,
    listSupplierAccountsByUserId: async () => [],
    listAdminSupplierAccounts: async () => [],
    updateAdminSupplierAccountPoolSettings: async () => {
      throw new Error('not_used')
    },
    deleteAdminSupplierAccount: async () => {
      throw new Error('not_used')
    },
    markSupplierHealthChecking: async () => {
      throw new Error('not_used')
    },
    updateSupplierHealth: async () => {
      throw new Error('not_used')
    },
  }

  return Object.freeze({ ...repository, ...overrides })
}

describe('CLIProxy sidecar connector', () => {
  test('rejects direct sidecar config with plaintext non-local HTTP base URL', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({ ...sidecarConfig, baseUrl: 'http://sidecar.example.com' }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test('accepts internal HTTP sidecar and streaming base URLs when explicitly allowed', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({
          ...sidecarConfig,
          baseUrl: 'http://sidecar:9090',
          streamingBaseUrl: 'http://cpa-router:8080',
          allowHttp: true,
        }),
        fetch: vi.fn(),
      }),
    ).not.toThrow()
  })

  test('accepts cpa-router-only HTTP runtime without legacy sidecar allow flag', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({
          baseUrl: 'http://cpa-router:8080',
          timeoutMs: 5000,
          managementBaseUrl: 'http://cpa-router:8080',
          managementBearerToken: 'internal-cpa-token',
          streamingBaseUrl: 'http://cpa-router:8080',
          streamingBearerToken: 'internal-cpa-token',
          authorizationUrlAllowlist: Object.freeze([
            Object.freeze({ protocol: 'https:' as const, hostname: 'auth.openai.com', pathPrefix: '/' }),
            Object.freeze({ protocol: 'https:' as const, hostname: 'claude.ai', pathPrefix: '/' }),
            Object.freeze({ protocol: 'https:' as const, hostname: 'accounts.google.com', pathPrefix: '/' }),
          ]),
        }),
        fetch: vi.fn(),
      }),
    ).not.toThrow()
  })

  test('rejects cpa-router-only HTTP runtime on private IP aliases without explicit legacy HTTP allowance', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({
          ...sidecarConfig,
          baseUrl: 'http://10.0.0.8:8080',
          managementBaseUrl: 'http://10.0.0.8:8080',
          streamingBaseUrl: 'http://10.0.0.8:8080',
        }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test('rejects direct sidecar config with a non-root base URL path', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({ ...sidecarConfig, baseUrl: 'https://sidecar.example.com/proxy' }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test.each([
    ['blank hostname', Object.freeze({ protocol: 'https:' as const, hostname: '   ', pathPrefix: '/oauth' })],
    ['non-numeric port', Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', port: 'abc', pathPrefix: '/oauth' })],
    ['path prefix includes query', Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth?next=1' })],
    ['path prefix with leading whitespace', Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: ' /oauth' })],
    ['path prefix with trailing whitespace', Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth ' })],
  ])('rejects direct sidecar config with invalid authorization allowlist entry: %s', (_name, invalidEntry) => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({
          ...sidecarConfig,
          authorizationUrlAllowlist: Object.freeze([invalidEntry]),
        }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test.each(['ftp:', 'javascript:'])('rejects runtime-invalid allowlist protocol values: %s', (invalidProtocol) => {
    const runtimeInvalidConfig = Object.freeze({
      ...sidecarConfig,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: invalidProtocol,
          hostname: 'connect.example.com',
          pathPrefix: '/oauth',
        }),
      ]),
    }) as unknown as typeof sidecarConfig

    expect(() =>
      createCLIProxySidecarConnector({
        config: runtimeInvalidConfig,
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test('accepts https allowlist entries for non-local hosts', () => {
    const validProtocolConfig = Object.freeze({
      ...sidecarConfig,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'https:' as const,
          hostname: 'connect.example.com',
          pathPrefix: '/oauth',
        }),
      ]),
    })

    expect(() =>
      createCLIProxySidecarConnector({
        config: validProtocolConfig,
        fetch: vi.fn(),
      }),
    ).not.toThrow()
  })

  test.each(['localhost', '127.0.0.1', '[::1]', '::1'])('accepts local http allowlist hostname: %s', (hostname) => {
    const localHttpAllowlistConfig = Object.freeze({
      ...sidecarConfig,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'http:' as const,
          hostname,
          pathPrefix: '/oauth',
        }),
      ]),
    })

    expect(() =>
      createCLIProxySidecarConnector({
        config: localHttpAllowlistConfig,
        fetch: vi.fn(),
      }),
    ).not.toThrow()
  })

  test.each(['connect.example.com', 'internal.connect.example.com'])(
    'rejects non-local http allowlist hostname: %s',
    (hostname) => {
      const invalidHttpAllowlistConfig = Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({
            protocol: 'http:' as const,
            hostname,
            pathPrefix: '/oauth',
          }),
        ]),
      })

      expect(() =>
        createCLIProxySidecarConnector({
          config: invalidHttpAllowlistConfig,
          fetch: vi.fn(),
        }),
      ).toThrow('cliproxy_sidecar_config_invalid')
    },
  )

  test.each([
    ['zero', 0],
    ['negative', -1],
    ['non-integer', 1.5],
    ['NaN', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['exceeds platform timer max', 2_147_483_648],
  ])('rejects direct sidecar config with invalid timeoutMs: %s', (_name, timeoutMs) => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({ ...sidecarConfig, timeoutMs }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test('rejects direct sidecar config when bearerToken contains CRLF characters', () => {
    expect(() =>
      createCLIProxySidecarConnector({
        config: Object.freeze({ ...sidecarConfig, bearerToken: 'abc\r\nx:y' }),
        fetch: vi.fn(),
      }),
    ).toThrow('cliproxy_sidecar_config_invalid')
  })

  test('refreshes sidecar supplier health and normalizes the result shape', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        supportedModels: ['gpt-5.5'],
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).resolves.toEqual({
      status: 'checked',
      healthState: 'healthy',
      supportedModels: ['gpt-5.5'],
      checkedAt: '2026-04-25T00:01:00.000Z',
      lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
      cooldownUntil: null,
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4010/supplier-accounts/refresh-health',
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
        body: JSON.stringify({ supplierAccountId: 'supplier-account-1', provider: 'openai', connectorAccountRef: 'connector-account-1' }),
      }),
    )
  })

  describe('refreshHealth output contract hardening', () => {
    test('returns a frozen checked result object', async () => {
      const fetchMock = vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
      )
      const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      expect(Object.isFrozen(result)).toBe(true)
    })

    test('returns supportedModels as a frozen copy unaffected by post-response mutation', async () => {
      const sidecarSupportedModels = ['gpt-5.5']
      const fetchMock = vi.fn(async () => {
        const response = createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: sidecarSupportedModels,
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        })

        sidecarSupportedModels.push('gpt-4.1')

        return response
      })
      const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result')
      }

      expect(result.supportedModels).toEqual(['gpt-5.5'])
      expect(result.supportedModels).not.toBe(sidecarSupportedModels)
      expect(Object.isFrozen(result.supportedModels)).toBe(true)
    })

    test('scrubs token-like content from safeMessage when present', async () => {
      const fetchMock = vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'degraded',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: 'sidecar hint token=abc123',
        }),
      )
      const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result')
      }

      expect(result.safeMessage).toContain('token=[redacted]')
      expect(result.safeMessage).not.toContain('abc123')
    })

    test('omits safeMessage when sidecar returns whitespace-only message', async () => {
      const fetchMock = vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: '      ',
        }),
      )
      const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result')
      }

      expect(result).not.toHaveProperty('safeMessage')
    })

    test.each([
      ['CRLF', 'sidecar degraded\r\nraw-secret'],
      ['U+2028 line separator', 'sidecar degraded raw-secret'],
      ['U+2029 paragraph separator', 'sidecar degraded raw-secret'],
      ['U+202E format control', 'sidecar degraded‮raw-secret'],
    ])('fails closed when safeMessage contains %s characters', async (_name, safeMessage) => {
      const fetchMock = vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'degraded',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage,
        }),
      )
      const connector = createCLIProxySidecarConnector({
        config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
        fetch: fetchMock,
      })

      const capturedError = await connector
        .refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })
        .then(() => null)
        .catch((error: unknown) => error)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(capturedError).toBeInstanceOf(Error)

      const thrownError = capturedError as Error
      expect(thrownError.message).toBe('cliproxy_sidecar_refresh_health_failed')

      const serializedError = JSON.stringify({
        name: thrownError.name,
        message: thrownError.message,
        stack: thrownError.stack,
        cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
        ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
      })

      expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|safeMessage|connector-account-1/)
    })

    test('trims surrounding whitespace from scrubbed safeMessage and keeps redaction', async () => {
      const fetchMock = vi.fn(async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'degraded',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: '   token=abc123   ',
        }),
      )
      const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result')
      }

      expect(result.safeMessage).toBe('token=[redacted]')
      expect(result.safeMessage).not.toContain('abc123')
    })
  })

  test('sends only approved refresh health request fields even when extra fields are supplied', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    type RefreshHealthRequest = Parameters<(typeof connector)['refreshHealth']>[0]

    const refreshRequestWithExtras: Readonly<
      RefreshHealthRequest & {
        encryptedCredentialRef: string
        bearerToken: string
        accessToken: string
      }
    > = Object.freeze({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      provider: 'openai',
      encryptedCredentialRef: 'kms://credential-ref-should-not-send',
      bearerToken: 'request-bearer-should-not-send',
      accessToken: 'access-token-should-not-send',
    })

    await connector.refreshHealth(refreshRequestWithExtras)

    const call = fetchMock.mock.calls.at(0)
    expect(call).toBeDefined()
    const init = call?.[1]
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>

    expect(sentBody).toEqual({
      supplierAccountId: 'supplier-account-1',
      provider: 'openai',
      connectorAccountRef: 'connector-account-1',
    })
    expect(sentBody).not.toHaveProperty('encryptedCredentialRef')
    expect(sentBody).not.toHaveProperty('bearerToken')
    expect(sentBody).not.toHaveProperty('accessToken')
    expect(refreshRequestWithExtras).toEqual({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      provider: 'openai',
      encryptedCredentialRef: 'kms://credential-ref-should-not-send',
      bearerToken: 'request-bearer-should-not-send',
      accessToken: 'access-token-should-not-send',
    })
  })

  test('defaults refresh health supportedModels to a frozen empty array when omitted', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

    expect(result.status).toBe('checked')
    if (result.status !== 'checked') {
      throw new Error('Expected checked refresh health result')
    }

    expect(result.supportedModels).toEqual([])
    expect(Object.isFrozen(result.supportedModels)).toBe(true)
  })

  test('copies and freezes refresh health supportedModels so later fixture mutation cannot affect result', async () => {
    const supportedModelsFixture = ['gpt-5.5']
    const parsedRefreshHealthBody = Object.freeze({
      status: 'checked',
      healthState: 'healthy',
      supportedModels: supportedModelsFixture,
      checkedAt: '2026-04-25T00:01:00.000Z',
      lastTokenRefreshAt: null,
      cooldownUntil: null,
    })

    const parseSpy = vi.spyOn(JSON, 'parse').mockImplementationOnce(() => parsedRefreshHealthBody)
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 200,
        body: '{"status":"checked"}',
        headers: { 'content-type': 'application/json' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    try {
      const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

      expect(result.status).toBe('checked')
      if (result.status !== 'checked') {
        throw new Error('Expected checked refresh health result')
      }

      expect(result.supportedModels).toEqual(['gpt-5.5'])
      expect(result.supportedModels).not.toBe(supportedModelsFixture)
      expect(Object.isFrozen(result.supportedModels)).toBe(true)

      supportedModelsFixture.push('gpt-4.1')
      expect(supportedModelsFixture).toEqual(['gpt-5.5', 'gpt-4.1'])
      expect(result.supportedModels).toEqual(['gpt-5.5'])
    } finally {
      parseSpy.mockRestore()
    }
  })

  test('scrubs secret-looking key-value pairs from refresh health safeMessage values', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'degraded',
        supportedModels: ['gpt-5.5'],
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
        safeMessage:
          'diag access_token=abc123 refresh_token = "ref-123" client_secret:sec-123 id_token : "id-123" x-api-key = key-123 apiKey=camel-123 xApiKey=xcamel-123 authorizationHeader=Bearer bearer2-123 cookie=session-cookie-123 Authorization: Bearer bearer-123 "token":"json-123" token="quoted-123"',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })
    const serialized = JSON.stringify(result)

    expect(result).toMatchObject({
      status: 'checked',
      healthState: 'degraded',
    })

    if (result.status !== 'checked') {
      throw new Error('Expected checked refresh health result')
    }

    const safeMessage = result.safeMessage ?? ''
    expect(safeMessage).toContain('access_token=[redacted]')
    expect(safeMessage).toContain('refresh_token=[redacted]')
    expect(safeMessage).toContain('client_secret=[redacted]')
    expect(safeMessage).toContain('id_token=[redacted]')
    expect(safeMessage).toContain('x-api-key=[redacted]')
    expect(safeMessage).toContain('apiKey=[redacted]')
    expect(safeMessage).toContain('xApiKey=[redacted]')
    expect(safeMessage).toContain('authorizationHeader=[redacted]')
    expect(safeMessage).toContain('cookie=[redacted]')
    expect(safeMessage).toContain('Authorization=[redacted]')
    expect(safeMessage).toContain('"token"=[redacted]')
    expect(safeMessage).toContain('token=[redacted]')

    expect(serialized).not.toMatch(/abc123|ref-123|sec-123|id-123|key-123|camel-123|xcamel-123|bearer2-123|session-cookie-123|bearer-123|json-123|quoted-123/)
  })

  test('streams sidecar JSONL events into normalized connector events and calls /supplier-chat/completions/stream', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createTextResponse({
        status: 200,
        body: [
          JSON.stringify({ type: 'first_token', occurredAt: '2026-04-25T00:02:00.000Z', upstreamRequestId: 'upstream-req-1' }),
          JSON.stringify({ type: 'chunk', occurredAt: '2026-04-25T00:02:00.050Z', delta: 'Hello' }),
          JSON.stringify({
            type: 'usage_received',
            occurredAt: '2026-04-25T00:02:00.100Z',
            usage: { inputTokens: 12, outputTokens: 3, billableUnits: 15 },
          }),
          JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        ].join('\n'),
        headers: { 'content-type': 'application/x-ndjson' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      }),
    )

    expect(result).toEqual([
      { type: 'first_token', occurredAt: '2026-04-25T00:02:00.000Z', upstreamRequestId: 'upstream-req-1' },
      { type: 'chunk', occurredAt: '2026-04-25T00:02:00.050Z', delta: 'Hello' },
      {
        type: 'usage_received',
        occurredAt: '2026-04-25T00:02:00.100Z',
        usage: { inputTokens: 12, outputTokens: 3, billableUnits: 15 },
      },
      { type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' },
    ])
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4010/supplier-chat/completions/stream',
      expect.objectContaining({ method: 'POST', redirect: 'manual' }),
    )
  })

  test('accepts streaming responses larger than management JSON body limit', async () => {
    const largeChunkEvents = Array.from({ length: 80 }, (_, index) =>
      JSON.stringify({
        type: 'chunk',
        occurredAt: new Date(Date.UTC(2026, 3, 25, 0, 2, index)).toISOString(),
        delta: 'x'.repeat(1000),
      }),
    )
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createTextResponse({
        status: 200,
        body: [
          JSON.stringify({ type: 'first_token', occurredAt: '2026-04-25T00:01:59.000Z', upstreamRequestId: 'upstream-req-1' }),
          ...largeChunkEvents,
          JSON.stringify({
            type: 'usage_received',
            occurredAt: '2026-04-25T00:03:20.000Z',
            usage: { inputTokens: 12, outputTokens: 80_000, billableUnits: 80_012 },
          }),
          JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:03:21.000Z' }),
        ].join('\n'),
        headers: { 'content-type': 'application/x-ndjson' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'write a long answer' }],
        stream: true,
      }),
    )

    expect(result).toHaveLength(83)
    expect(result[0]).toEqual({ type: 'first_token', occurredAt: '2026-04-25T00:01:59.000Z', upstreamRequestId: 'upstream-req-1' })
    expect(result.at(-2)).toEqual({
      type: 'usage_received',
      occurredAt: '2026-04-25T00:03:20.000Z',
      usage: { inputTokens: 12, outputTokens: 80_000, billableUnits: 80_012 },
    })
    expect(result.at(-1)).toEqual({ type: 'completed', occurredAt: '2026-04-25T00:03:21.000Z' })
  })

  test('passes OpenAI tool config to cpa-router and normalizes tool_call_delta events', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createTextResponse({
        status: 200,
        body: [
          JSON.stringify({
            type: 'tool_call_delta',
            occurredAt: '2026-04-25T00:02:00.075Z',
            toolCallDelta: {
              index: 0,
              id: 'call_123',
              type: 'function',
              function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' },
            },
          }),
          JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        ].join('\n'),
        headers: { 'content-type': 'application/x-ndjson' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'call tool' }],
        toolConfig: {
          tools: [{ type: 'function', function: { name: 'exec_command' } }],
          toolChoice: { type: 'function', function: { name: 'exec_command' } },
          parallelToolCalls: false,
        },
        stream: true,
      }),
    )

    expect(result).toEqual([
      {
        type: 'tool_call_delta',
        occurredAt: '2026-04-25T00:02:00.075Z',
        toolCallDelta: {
          index: 0,
          id: 'call_123',
          type: 'function',
          function: { name: 'exec_command', arguments: '{"cmd":"pwd"}' },
        },
      },
      { type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' },
    ])

    const init = fetchMock.mock.calls.at(0)?.[1]
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(sentBody).toMatchObject({
      model: 'gpt-5.5',
      tools: [{ type: 'function', function: { name: 'exec_command' } }],
      tool_choice: { type: 'function', function: { name: 'exec_command' } },
      parallel_tool_calls: false,
      stream: true,
    })
  })

  test('yields first streaming event before the second chunk is released', async () => {
    let releaseSecondChunk: (() => void) | undefined
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve
    })

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder()
        controller.enqueue(
          encoder.encode(`${JSON.stringify({ type: 'first_token', occurredAt: '2026-04-25T00:02:00.000Z', upstreamRequestId: 'upstream-req-1' })}\n`),
        )

        await secondChunkGate

        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' })}\n`))
        controller.close()
      },
    })

    const fetchMock = vi.fn(async () =>
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      }),
    )

    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })
    const iterator = connector
      .executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      })
      [Symbol.asyncIterator]()

    const firstEvent = await iterator.next()
    expect(firstEvent.done).toBe(false)
    expect(firstEvent.value).toEqual({ type: 'first_token', occurredAt: '2026-04-25T00:02:00.000Z', upstreamRequestId: 'upstream-req-1' })

    let secondResolved = false
    const secondEventPromise = iterator.next().then((value) => {
      secondResolved = true
      return value
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(secondResolved).toBe(false)

    releaseSecondChunk?.()

    await expect(secondEventPromise).resolves.toEqual({
      done: false,
      value: { type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' },
    })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
  })

  test('accepts application/ndjson content type for streaming responses', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 200,
        body: JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        headers: { 'content-type': 'application/ndjson' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      }),
    )

    expect(result).toEqual([{ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }])
  })

  test('scrubs token-like content from streaming upstream_failed safeMessage values', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 200,
        body: JSON.stringify({
          type: 'upstream_failed',
          occurredAt: '2026-04-25T00:02:00.200Z',
          retryable: false,
          afterFirstToken: true,
          failureCode: 'upstream_error',
          safeMessage: 'upstream failed access_token=raw-secret connectorAccountRef=connector-account-1',
        }),
        headers: { 'content-type': 'application/x-ndjson' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const result = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      }),
    )

    expect(result).toEqual([
      {
        type: 'upstream_failed',
        occurredAt: '2026-04-25T00:02:00.200Z',
        retryable: false,
        afterFirstToken: true,
        failureCode: 'upstream_error',
        safeMessage: 'upstream failed access_token=[redacted] connectorAccountRef=[redacted]',
      },
    ])
    expect(JSON.stringify(result)).not.toContain('raw-secret')
    expect(JSON.stringify(result)).not.toContain('connector-account-1')
  })

  test('sends only approved streaming request fields and does not mutate caller-owned nested request payload', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createTextResponse({
        status: 200,
        body: JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        headers: { 'content-type': 'application/jsonl' },
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    const nestedMessages = Object.freeze([
      Object.freeze({ role: 'system' as const, content: 'system prompt' }),
      Object.freeze({ role: 'user' as const, content: 'hello 世界' }),
    ])

    const request = Object.freeze({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      provider: 'openai' as const,
      model: 'gpt-5.5',
      messages: nestedMessages,
      stream: true as const,
      accessToken: 'should-not-send',
      safeMessage: 'should-not-send',
    })

    await collectConnectorEvents(connector.executeStreamingRequest(request))

    const call = fetchMock.mock.calls.at(0)
    expect(call).toBeDefined()
    const init = call?.[1]
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>

    expect(sentBody).toEqual({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      provider: 'openai',
      model: 'gpt-5.5',
      messages: [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: 'hello 世界' },
      ],
      stream: true,
    })
    expect(sentBody).not.toHaveProperty('accessToken')
    expect(sentBody).not.toHaveProperty('safeMessage')

    expect(request).toEqual({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'connector-account-1',
      authId: 'auth-id',
      executionSessionId: 'execution-session-id',
      provider: 'openai',
      model: 'gpt-5.5',
      messages: [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: 'hello 世界' },
      ],
      stream: true,
      accessToken: 'should-not-send',
      safeMessage: 'should-not-send',
    })
    expect(request.messages).toEqual([
      { role: 'system', content: 'system prompt' },
      { role: 'user', content: 'hello 世界' },
    ])
  })

  test('sends configured bearer token header for streaming', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 200,
        body: JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'synthetic-sidecar-token-stream' }),
      fetch: fetchMock,
    })

    await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [],
        stream: true,
      }),
    )

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer synthetic-sidecar-token-stream',
        }),
      }),
    )
  })

  test('uses cpa-router streaming base URL and bearer token without changing streaming behavior', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 200,
        body: JSON.stringify({ type: 'completed', occurredAt: '2026-04-25T00:02:00.200Z' }),
        headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        bearerToken: 'synthetic-sidecar-management-token',
        streamingBaseUrl: 'http://127.0.0.1:4020',
        streamingBearerToken: 'synthetic-cpa-router-token-stream',
      }),
      fetch: fetchMock,
    })

    await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [],
        stream: true,
      }),
    )

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4020/supplier-chat/completions/stream',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer synthetic-cpa-router-token-stream',
        }),
      }),
    )
  })

  test('uses cpa-router management base URL and bearer token for supplier management calls when configured', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async (input) => {
      const requestUrl = String(input)

      if (requestUrl.endsWith('/supplier-connections/start')) {
        return createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'cpa-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        })
      }

      if (requestUrl.endsWith('/supplier-connections/complete')) {
        return createJsonResponse({
          connectorAccountRef: 'cpa-account-1',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
          planTier: 'plus',
        })
      }

      if (requestUrl.endsWith('/supplier-accounts/refresh-health')) {
        return createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        })
      }

      throw new Error(`unexpected URL: ${requestUrl}`)
    })
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        bearerToken: 'synthetic-legacy-sidecar-token',
        managementBaseUrl: 'http://127.0.0.1:4020',
        managementBearerToken: 'synthetic-cpa-router-management-token',
        streamingBaseUrl: 'http://127.0.0.1:4020',
        streamingBearerToken: 'synthetic-cpa-router-streaming-token',
      }),
      fetch: fetchMock,
    })

    await connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
    await connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'cpa-session-1' })
    await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'cpa-account-1', provider: 'openai' })

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      'http://127.0.0.1:4020/supplier-connections/start',
      'http://127.0.0.1:4020/supplier-connections/complete',
      'http://127.0.0.1:4020/supplier-accounts/refresh-health',
    ])
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toEqual(
        expect.objectContaining({
          headers: expect.objectContaining({
            authorization: 'Bearer synthetic-cpa-router-management-token',
          }),
        }),
      )
    }
  })

  test.each([
    ['non-2xx', async () => createTextResponse({ status: 500, body: 'token=raw-secret', headers: { 'content-type': 'application/x-ndjson' } })],
    [
      'malformed event schema',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({ type: 'usage_received', occurredAt: '2026-04-25T00:02:00.100Z', usage: { inputTokens: 'x' } }),
          headers: { 'content-type': 'application/jsonl' },
        }),
    ],
    [
      'chunk delta with unicode control/format characters',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({ type: 'chunk', occurredAt: '2026-04-25T00:02:00.050Z', delta: 'Hello‮raw-secret' }),
          headers: { 'content-type': 'application/x-ndjson' },
        }),
    ],
  ])('fails closed with cliproxy_sidecar_streaming_failed for %s without leaking raw payload', async (_name, responseFactory) => {
    const fetchMock = vi.fn(responseFactory)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await collectConnectorEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'connector-account-1',
        authId: 'auth-id',
        executionSessionId: 'execution-session-id',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        stream: true,
      }),
    )
      .then(() => null)
      .catch((error: unknown) => error)

    expect(capturedError).toBeInstanceOf(Error)
    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_streaming_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|supplier-account-1|connector-account-1|usage_received/)
  })

  test('starts a sidecar connection and normalizes the result shape', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toEqual({
      status: 'started',
      connectorType: 'cliproxy_sidecar',
      provider: 'openai',
      authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
      connectorSessionRef: 'sidecar-session-1',
      expiresAt: '2099-01-01T00:15:00.000Z',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4010/supplier-connections/start',
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
        body: JSON.stringify({ supplierUserId: 'supplier-user-1', provider: 'openai' }),
      }),
    )
  })

  test('sends only approved startConnection request fields and does not mutate caller-owned request', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    type StartRequest = Parameters<(typeof connector)['startConnection']>[0]

    const startRequestWithExtras: Readonly<
      StartRequest & {
        encryptedCredentialRef: string
        bearerToken: string
        accessToken: string
        internalReservationId: string
      }
    > = Object.freeze({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      encryptedCredentialRef: 'kms://credential-ref-should-not-send',
      bearerToken: 'request-bearer-should-not-send',
      accessToken: 'access-token-should-not-send',
      internalReservationId: 'internal-reservation-id-should-not-send',
    })

    await connector.startConnection(startRequestWithExtras)

    const call = fetchMock.mock.calls.at(0)
    expect(call).toBeDefined()
    const init = call?.[1]
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>

    expect(sentBody).toEqual({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
    })
    expect(sentBody).not.toHaveProperty('encryptedCredentialRef')
    expect(sentBody).not.toHaveProperty('bearerToken')
    expect(sentBody).not.toHaveProperty('accessToken')
    expect(sentBody).not.toHaveProperty('internalReservationId')
    expect(startRequestWithExtras).toEqual({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      encryptedCredentialRef: 'kms://credential-ref-should-not-send',
      bearerToken: 'request-bearer-should-not-send',
      accessToken: 'access-token-should-not-send',
      internalReservationId: 'internal-reservation-id-should-not-send',
    })
  })

  test('sends configured bearer token as an authorization header for startConnection', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'synthetic-sidecar-token-01' }),
      fetch: fetchMock,
    })

    await connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: 'Bearer synthetic-sidecar-token-01',
        }),
      }),
    )
  })

  test('does not send authorization header for startConnection when bearer token is missing', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('does not send authorization header for startConnection when bearer token is whitespace-only', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: '   \t   ' }),
      fetch: fetchMock,
    })

    await connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('completes a sidecar connection and normalizes the result shape', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(
      connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' }),
    ).resolves.toEqual({
      status: 'connected',
      provider: 'openai',
      connectorType: 'cliproxy_sidecar',
      connectorAccountRef: 'sidecar-account-1',
      encryptedCredentialRef: 'kms://credential-ref-1',
      accountLabel: 'Production OpenAI',
      connectedAt: '2026-04-25T00:00:00.000Z',
      planTier: null,
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4010/supplier-connections/complete',
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
        body: JSON.stringify({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' }),
        headers: expect.objectContaining({ accept: 'application/json', 'content-type': 'application/json' }),
      }),
    )
  })

  test('sends configured bearer token for completion requests', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'synthetic-sidecar-token-02' }),
      fetch: fetchMock,
    })

    await connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: 'Bearer synthetic-sidecar-token-02',
        }),
      }),
    )
  })

  test('does not send authorization header for completion requests when bearer token is missing', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('does not send authorization header for completion requests when bearer token is whitespace-only', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: '   \t  ' }),
      fetch: fetchMock,
    })

    await connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('sends configured bearer token for refresh health requests', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        supportedModels: ['gpt-5.5'],
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'synthetic-sidecar-token-03' }),
      fetch: fetchMock,
    })

    await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: 'Bearer synthetic-sidecar-token-03',
        }),
      }),
    )
  })

  test('does not send authorization header for refresh health requests when bearer token is missing', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        supportedModels: ['gpt-5.5'],
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('does not send authorization header for refresh health requests when bearer token is whitespace-only', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        status: 'checked',
        healthState: 'healthy',
        supportedModels: ['gpt-5.5'],
        checkedAt: '2026-04-25T00:01:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: '  \t   ' }),
      fetch: fetchMock,
    })

    await connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })

    const call = fetchMock.mock.calls[0]
    expect(call).toBeDefined()
    const [, init] = call
    const headers = new Headers(init?.headers)

    expect(headers.get('accept')).toBe('application/json')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBeNull()
  })

  test('sends only approved completion request fields even when caller-owned request object includes extra fields', async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    type CompletionRequest = Parameters<(typeof connector)['completeConnection']>[0]

    const completionRequestWithExtras: CompletionRequest & {
      connectorAccountRef: string
      encryptedCredentialRef: string
      accountLabel: string
      accessToken: string
      bearerToken: string
      apiKey: string
      clientSecret: string
      completionReservationToken: string
      completionReservedUntil: string
      connectorSessionId: string
      connectorSessionStatus: string
      internalReservationId: string
      createdAt: string
      updatedAt: string
    } = {
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: 'sidecar-session-1',
      connectorAccountRef: 'sidecar-account-should-not-send',
      encryptedCredentialRef: 'kms://credential-ref-should-not-send',
      accountLabel: 'label-should-not-send',
      accessToken: 'access-token-should-not-send',
      bearerToken: 'bearer-token-should-not-send',
      apiKey: 'api-key-should-not-send',
      clientSecret: 'client-secret-should-not-send',
      completionReservationToken: 'reservation-token-should-not-send',
      completionReservedUntil: '2099-01-01T00:15:00.000Z',
      connectorSessionId: 'connector-session-id-should-not-send',
      connectorSessionStatus: 'pending',
      internalReservationId: 'internal-reservation-id-should-not-send',
      createdAt: '2026-04-25T00:00:00.000Z',
      updatedAt: '2026-04-25T00:00:00.000Z',
    }

    await connector.completeConnection(completionRequestWithExtras)

    const call = fetchMock.mock.calls.at(0)
    expect(call).toBeDefined()
    const init = call?.[1]
    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>

    expect(sentBody).toEqual({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: 'sidecar-session-1',
    })
    expect(sentBody).not.toHaveProperty('connectorAccountRef')
    expect(sentBody).not.toHaveProperty('encryptedCredentialRef')
    expect(sentBody).not.toHaveProperty('accountLabel')
    expect(sentBody).not.toHaveProperty('accessToken')
    expect(sentBody).not.toHaveProperty('bearerToken')
    expect(sentBody).not.toHaveProperty('apiKey')
    expect(sentBody).not.toHaveProperty('clientSecret')
    expect(sentBody).not.toHaveProperty('completionReservationToken')
    expect(sentBody).not.toHaveProperty('completionReservedUntil')
    expect(sentBody).not.toHaveProperty('connectorSessionId')
    expect(sentBody).not.toHaveProperty('connectorSessionStatus')
    expect(sentBody).not.toHaveProperty('internalReservationId')
    expect(sentBody).not.toHaveProperty('createdAt')
    expect(sentBody).not.toHaveProperty('updatedAt')
  })

  test('preserves completeConnection JSON body shape with and without bearer configuration', async () => {
    const completionRequest = Object.freeze({
      supplierUserId: 'supplier-user-1',
      provider: 'openai' as const,
      connectorSessionRef: 'sidecar-session-1',
    })
    const responseFactory = (): Response =>
      createJsonResponse({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
        connectedAt: '2026-04-25T00:00:00.000Z',
      })

    const fetchWithoutBearer = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => responseFactory())
    const connectorWithoutBearer = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchWithoutBearer })

    await connectorWithoutBearer.completeConnection(completionRequest)

    const withoutBearerCall = fetchWithoutBearer.mock.calls.at(0)
    expect(withoutBearerCall).toBeDefined()
    const withoutBearerInit = withoutBearerCall?.[1]
    expect(withoutBearerInit).toBeDefined()
    expect(withoutBearerInit?.headers).toEqual(expect.objectContaining({ accept: 'application/json', 'content-type': 'application/json' }))
    expect(JSON.parse(String(withoutBearerInit?.body))).toEqual(completionRequest)

    const fetchWithBearer = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => responseFactory())
    const connectorWithBearer = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchWithBearer,
    })

    await connectorWithBearer.completeConnection(completionRequest)

    const withBearerCall = fetchWithBearer.mock.calls.at(0)
    expect(withBearerCall).toBeDefined()
    const withBearerInit = withBearerCall?.[1]
    expect(withBearerInit).toBeDefined()
    expect(withBearerInit?.headers).toEqual(
      expect.objectContaining({
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer sidecar-secret-token',
      }),
    )
    expect(JSON.parse(String(withBearerInit?.body))).toEqual(completionRequest)
  })

  test.each([
    ['structured business failure', async () => createJsonResponse({ status: 'failed', reason: 'completion_not_completed' }, 409)],
  ])('classifies explicit not-completed business failure as retryable for %s', async (_name, responseFactory) => {
    const fetchMock = vi.fn(responseFactory)
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })).rejects.toThrow(
      ConnectorCompletionNotCompletedError,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['empty business failure body', async () => createTextResponse({ status: 409, body: '', headers: { 'content-type': 'application/json' } })],
    ['null business failure body', async () => createTextResponse({ status: 409, body: 'null', headers: { 'content-type': 'application/json' } })],
    ['malformed business failure payload', async () => createJsonResponse({ status: 'failed' }, 409)],
  ])('classifies malformed completion business failure as unknown for %s', async (_name, responseFactory) => {
    const fetchMock = vi.fn(responseFactory)
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })).rejects.toThrow(
      ConnectorCompletionUnknownError,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['non-2xx raw body', async () => createTextResponse({ status: 500, body: 'token=raw-secret' })],
    ['redirect response', async () => createTextResponse({ status: 302, body: '', headers: { location: 'https://evil.example.com/oauth' } })],
    ['invalid JSON', async () => createTextResponse({ status: 200, body: '{', headers: { 'content-type': 'application/json' } })],
    [
      'empty 2xx body',
      async () =>
        createTextResponse({
          status: 200,
          body: '',
          headers: { 'content-type': 'application/json' },
        }),
    ],
    [
      'null 2xx body',
      async () =>
        createTextResponse({
          status: 200,
          body: 'null',
          headers: { 'content-type': 'application/json' },
        }),
    ],
    [
      'valid JSON body with missing content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            connectorAccountRef: 'sidecar-account-1',
            encryptedCredentialRef: 'kms://credential-ref-1',
            accountLabel: 'Production OpenAI',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
        }),
    ],
    [
      'valid JSON body with text/plain content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            connectorAccountRef: 'sidecar-account-1',
            encryptedCredentialRef: 'kms://credential-ref-1',
            accountLabel: 'Production OpenAI',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    ],
    [
      'valid JSON body with application/jsonp content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            connectorAccountRef: 'sidecar-account-1',
            encryptedCredentialRef: 'kms://credential-ref-1',
            accountLabel: 'Production OpenAI',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
          headers: { 'content-type': 'application/jsonp' },
        }),
    ],
    ['schema mismatch', async () => createJsonResponse({ connectorAccountRef: 'sidecar-account-1' })],
    [
      'unexpected keys',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
          accessToken: 'raw-secret',
        }),
    ],
    [
      'field length overflow',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'x'.repeat(513),
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'whitespace-only connectorAccountRef',
      async () =>
        createJsonResponse({
          connectorAccountRef: '   \n\t   ',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'overlong encryptedCredentialRef',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1',
          encryptedCredentialRef: `kms://${'x'.repeat(600)}`,
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'control characters in connectorAccountRef',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1\r\ninjected',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'control characters in encryptedCredentialRef',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1',
          encryptedCredentialRef: 'kms://credential-ref-1\r\ninjected',
          accountLabel: 'Production OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'whitespace-only accountLabel',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: '   \n\t   ',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    [
      'control characters in accountLabel',
      async () =>
        createJsonResponse({
          connectorAccountRef: 'sidecar-account-1',
          encryptedCredentialRef: 'kms://credential-ref-1',
          accountLabel: 'Production OpenAI\r\ninjected',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    ],
    ['oversized body', async () => createTextResponse({ status: 200, body: JSON.stringify({ data: 'x'.repeat(70_000) }) })],
  ])('classifies request-sent completion ambiguity as unknown for %s', async (_name, responseFactory) => {
    const fetchMock = vi.fn(responseFactory)
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })).rejects.toThrow(
      ConnectorCompletionUnknownError,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('classifies completion body read timeout as unknown', async () => {
    const fetchMock = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                init?.signal?.addEventListener('abort', () => controller.error(new DOMException('The operation was aborted.', 'AbortError')))
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        ),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })).rejects.toThrow(
      ConnectorCompletionUnknownError,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('classifies completion timeout as unknown', async () => {
    const fetchMock = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })).rejects.toThrow(
      ConnectorCompletionUnknownError,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('does not leak configured bearer token or sidecar body when completion fails', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: vi.fn(async () => createTextResponse({ status: 500, body: 'sidecar-secret-token raw-body-secret' })),
    })

    await expect(
      connector.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' }),
    ).rejects.not.toThrow(/sidecar-secret-token|raw-body-secret/)
  })

  test.each([
    [
      'unicode format control in connectorAccountRef',
      Object.freeze({
        connectorAccountRef: 'sidecar-account-1‮raw-secret',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI',
      }),
    ],
    [
      'unicode line separator in accountLabel',
      Object.freeze({
        connectorAccountRef: 'sidecar-account-1',
        encryptedCredentialRef: 'kms://credential-ref-1',
        accountLabel: 'Production OpenAI raw-secret',
      }),
    ],
  ])('classifies unicode trust-boundary control characters as unknown for %s without leakage', async (_name, payload) => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        ...payload,
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'sidecar-session-1' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(ConnectorCompletionUnknownError)

    const thrownError = capturedError as Error
    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|connectorAccountRef|accountLabel|kms:\/\//)
  })

  test('does not leak configured bearer token when sidecar fails', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: vi.fn(async () => createTextResponse({ status: 500, body: 'sidecar-secret-token' })),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.not.toThrow(/sidecar-secret-token/)
  })

  test.each([
    ['non-2xx response', async () => createTextResponse({ status: 500, body: 'token=raw-secret' })],
    ['redirect response', async () => createTextResponse({ status: 302, body: '', headers: { location: 'https://evil.example.com/oauth' } })],
    ['invalid JSON', async () => createTextResponse({ status: 200, body: '{', headers: { 'content-type': 'application/json' } })],
    [
      'valid JSON body with missing content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
        }),
    ],
    [
      'valid JSON body with text/plain content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    ],
    [
      'valid JSON body with application/jsonp content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          headers: { 'content-type': 'application/jsonp' },
        }),
    ],
    ['empty 2xx body', async () => createTextResponse({ status: 200, body: '', headers: { 'content-type': 'application/json' } })],
    ['null 2xx body', async () => createTextResponse({ status: 200, body: 'null', headers: { 'content-type': 'application/json' } })],
    ['schema mismatch', async () => createJsonResponse({ authorizationUrl: 'https://connect.example.com/oauth/start' })],
    ['oversized body', async () => createTextResponse({ status: 200, body: JSON.stringify({ data: 'x'.repeat(70_000) }) })],
  ])('fails closed for %s', async (_name, responseFactory) => {
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: vi.fn(responseFactory) })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test.each([
    [
      'empty connectorSessionRef',
      async () =>
        createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: '',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
    ],
    [
      'invalid expiresAt timestamp',
      async () =>
        createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: 'not-a-timestamp',
        }),
    ],
    [
      'unexpected response key',
      async () =>
        createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
          accessToken: 'raw-secret',
        }),
    ],
  ])('rejects malformed startConnection contract for %s', async (_name, responseFactory) => {
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: vi.fn(responseFactory) })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test('fails closed for whitespace-only connectorSessionRef without leaking sidecar response internals', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc&token=raw-secret',
        connectorSessionRef: '   \n\t  ',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|connectorSessionRef|authorizationUrl|expiresAt|token=/)
  })

  test('fails closed for overlong connectorSessionRef and keeps failure generic', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc&token=raw-secret',
        connectorSessionRef: `sidecar-session-${'x'.repeat(600)}`,
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|connectorSessionRef|authorizationUrl|expiresAt|token=|sidecar-session-/)
  })

  test('fails closed for connectorSessionRef with control characters and keeps failure generic', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc&token=raw-secret',
        connectorSessionRef: 'sidecar-session-1\r\ninjected',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|connectorSessionRef|authorizationUrl|expiresAt|token=|injected/)
  })

  test.each([
    ['unicode format control U+202E', 'sidecar-session-1‮raw-secret'],
    ['unicode line separator U+2028', 'sidecar-session-1 raw-secret'],
  ])('fails closed for connectorSessionRef containing %s without leakage', async (_name, connectorSessionRef) => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl: 'https://connect.example.com/oauth/start?state=abc&token=raw-secret',
        connectorSessionRef,
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|sidecar-secret-token|connectorSessionRef|authorizationUrl|expiresAt|token=|sidecar-session-1/)
  })

  test('keeps startConnection failures generic and scrubbed without raw sidecar body leakage', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 500,
        body: 'token=raw-secret connectorSessionRef=raw-session-ref expiresAt=2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|raw-session-ref|sidecar-secret-token|token=|connectorSessionRef=|expiresAt=/)
  })

  test.each([
    ['non-2xx response', async () => createTextResponse({ status: 500, body: 'token=raw-secret' })],
    ['redirect response', async () => createTextResponse({ status: 302, body: '', headers: { location: 'https://evil.example.com/health' } })],
    ['invalid JSON', async () => createTextResponse({ status: 200, body: '{', headers: { 'content-type': 'application/json' } })],
    [
      'valid JSON body with missing content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            status: 'checked',
            healthState: 'healthy',
            supportedModels: ['gpt-5.5'],
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
          }),
        }),
    ],
    [
      'valid JSON body with text/plain content-type',
      async () =>
        createTextResponse({
          status: 200,
          body: JSON.stringify({
            status: 'checked',
            healthState: 'healthy',
            supportedModels: ['gpt-5.5'],
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
          }),
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    ],
    ['empty 2xx body', async () => createTextResponse({ status: 200, body: '', headers: { 'content-type': 'application/json' } })],
    ['null 2xx body', async () => createTextResponse({ status: 200, body: 'null', headers: { 'content-type': 'application/json' } })],
    ['schema mismatch', async () => createJsonResponse({ status: 'checked', checkedAt: '2026-04-25T00:01:00.000Z' })],
    [
      'unexpected keys',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          accessToken: 'raw-secret',
        }),
    ],
    ['oversized body', async () => createTextResponse({ status: 200, body: JSON.stringify({ data: 'x'.repeat(70_000) }) })],
  ])('fails closed for refresh health %s', async (_name, responseFactory) => {
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: vi.fn(responseFactory) })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).rejects.toThrow('cliproxy_sidecar_refresh_health_failed')
  })

  test.each([
    [
      'invalid status value',
      async () =>
        createJsonResponse({
          status: 'ok',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'invalid supported model item type',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5', 123],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'blank supported model entry',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5', '   \n\t   '],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'overlong supported model entry',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: [`gpt-${'x'.repeat(300)}`],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'supported model entry with unicode line separator',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5 raw-model-secret'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'invalid timestamp format',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: 'not-a-timestamp',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'invalid lastTokenRefreshAt timestamp format',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: 'not-a-timestamp',
          cooldownUntil: null,
        }),
    ],
    [
      'invalid cooldownUntil timestamp format',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: 'not-a-timestamp',
        }),
    ],
  ])('rejects malformed refresh health schema shape for %s', async (_name, responseFactory) => {
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: vi.fn(responseFactory) })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).rejects.toThrow('cliproxy_sidecar_refresh_health_failed')
  })

  test('keeps refresh health failures generic across redirect-like responses without leaking sensitive fields', async () => {
    const fetchMock = vi.fn(async () =>
      createTextResponse({
        status: 303,
        body: 'connectorAccountRef=raw-connector-ref encryptedCredentialRef=kms://raw-credential-ref sidecar-secret-token',
        headers: { location: 'https://evil.example.com/health?token=raw-secret' },
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toContain('cliproxy_sidecar_refresh_health_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-connector-ref|raw-credential-ref|connector-account-1|sidecar-secret-token|raw-secret|kms:\/\//)
  })

  test('fails closed when refresh health request times out', async () => {
    const fetchMock = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).rejects.toThrow('cliproxy_sidecar_refresh_health_failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('does not leak configured bearer token or sidecar body when refresh health fails', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: vi.fn(async () => createTextResponse({ status: 500, body: 'sidecar-secret-token raw-body-secret' })),
    })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).rejects.not.toThrow(/sidecar-secret-token|raw-body-secret/)
  })

  test.each([
    ['non-2xx token-like raw response', async () => createTextResponse({ status: 500, body: 'token=raw-secret connectorAccountRef=acct-ref-raw' })],
    ['invalid json response', async () => createTextResponse({ status: 200, body: '{"token":"raw-secret"', headers: { 'content-type': 'application/json' } })],
    [
      'schema mismatch response',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          connectorAccountRef: 'acct-ref-raw',
          token: 'raw-secret',
        }),
    ],
    [
      'checked payload with blank supported model entry',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5', '   \n\t   raw-model-secret   '],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'checked payload with overlong supported model entry',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: [`gpt-${'x'.repeat(300)}raw-model-secret`],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'checked payload with unicode line separator in supported model entry',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5 raw-model-secret'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
        }),
    ],
    [
      'checked payload with empty safeMessage',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: '',
        }),
    ],
    [
      'checked payload with oversized safeMessage',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: `token=raw-secret-${'x'.repeat(1200)}`,
        }),
    ],
    [
      'checked payload with non-string safeMessage',
      async () =>
        createJsonResponse({
          status: 'checked',
          healthState: 'healthy',
          supportedModels: ['gpt-5.5'],
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: null,
          cooldownUntil: null,
          safeMessage: 42,
        }),
    ],
  ])('keeps refresh health adapter failures generic and scrubbed for %s', async (_name, responseFactory) => {
    const fetchMock = vi.fn(responseFactory)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_refresh_health_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toMatch(/raw-secret|acct-ref-raw|connector-account-1|sidecar-secret-token|token=|connectorAccountRef=|kms:\/\//)
  })

  test('does not retry refresh health when sidecar fails', async () => {
    const fetchMock = vi.fn(async () => createTextResponse({ status: 500, body: 'internal_error' }))
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(
      connector.refreshHealth({ supplierAccountId: 'supplier-account-1', connectorAccountRef: 'connector-account-1', provider: 'openai' }),
    ).rejects.toThrow('cliproxy_sidecar_refresh_health_failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('fails closed when the request times out', async () => {
    const fetchMock = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        }),
    )
    const connector = createCLIProxySidecarConnector({ config: sidecarConfig, fetch: fetchMock })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test('allows root path prefix to match public nested paths', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/' }),
        ]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
    })
  })

  test.each([
    ['allowlist includes explicit 443 and response omits port', 'https://connect.example.com/oauth/start?state=abc', '443'],
    ['allowlist omits port and response includes explicit 443', 'https://connect.example.com:443/oauth/start?state=abc', undefined],
  ])('accepts equivalent default https port when %s', async (_name, authorizationUrl, allowlistPort) => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({
            protocol: 'https:' as const,
            hostname: 'connect.example.com',
            ...(allowlistPort ? { port: allowlistPort } : {}),
            pathPrefix: '/oauth/',
          }),
        ]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl,
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl,
    })
  })

  test.each([
    ['allowlist includes explicit 80 and response omits port', 'http://localhost/oauth/start?state=abc', '80'],
    ['allowlist omits port and response includes explicit 80', 'http://localhost:80/oauth/start?state=abc', undefined],
  ])('accepts equivalent default http port when %s', async (_name, authorizationUrl, allowlistPort) => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({
            protocol: 'http:' as const,
            hostname: 'localhost',
            ...(allowlistPort ? { port: allowlistPort } : {}),
            pathPrefix: '/oauth',
          }),
        ]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl,
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl,
    })
  })

  test('enforces protocol parity even when host and path match an allowlist entry', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl: 'http://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test.each([
    ['debug path', 'https://connect.example.com/debug'],
    ['management path', 'https://connect.example.com/management'],
    ['metrics path', 'https://connect.example.com/metrics'],
  ])('keeps blocked public paths denied under broad allowlist for %s', async (_name, authorizationUrl) => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/' }),
        ]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl,
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test('fails closed when authorization URL allowlist is empty', async () => {
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        ...sidecarConfig,
        authorizationUrlAllowlist: Object.freeze([]),
      }),
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test.each([
    ['malformed URL', 'not-a-url'],
    ['disallowed host', 'https://evil.example.com/oauth/start'],
    ['disallowed path', 'https://connect.example.com/dashboard'],
    ['encoded management path', 'https://connect.example.com/oauth/%2e%2e/management'],
    ['userinfo host confusion', 'https://connect.example.com@evil.example.com/oauth/start'],
    ['embedded username and password', 'https://user:pass@connect.example.com/oauth/start'],
    ['embedded username', 'https://user@connect.example.com/oauth/start'],
    ['case-normalized host and path block', 'https://CONNECT.EXAMPLE.COM/METRICS'],
    ['trailing slash outside prefix', 'https://connect.example.com/oauth2/'],
  ])('fails closed for %s authorization URLs', async (_name, authorizationUrl) => {
    const connector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl,
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow('cliproxy_sidecar_start_failed')
  })

  test('allows realistically long allowlisted authorizationUrl payloads above 4096 bytes', async () => {
    const longAuthorizationUrl = `https://connect.example.com/oauth/start?state=${'x'.repeat(6_900)}`
    const connector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async () =>
        createJsonResponse({
          authorizationUrl: longAuthorizationUrl,
          connectorSessionRef: 'sidecar-session-1',
          expiresAt: '2099-01-01T00:15:00.000Z',
        }),
      ),
    })

    await expect(connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl: longAuthorizationUrl,
    })
  })

  test.each([
    ['overlong authorizationUrl', `https://connect.example.com/oauth/start?state=${'x'.repeat(10_000)}`],
    ['authorizationUrl with unicode format control', 'https://connect.example.com/oauth/start?state=abc‮raw-secret'],
    ['authorizationUrl with unicode line separator', 'https://connect.example.com/oauth/start?state=abc raw-secret'],
    ['authorizationUrl with unicode paragraph separator', 'https://connect.example.com/oauth/start?state=abc raw-secret'],
  ])('fails closed for abusive start authorization URL payload: %s', async (_name, authorizationUrl) => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        authorizationUrl,
        connectorSessionRef: 'sidecar-session-1',
        expiresAt: '2099-01-01T00:15:00.000Z',
      }),
    )
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({ ...sidecarConfig, bearerToken: 'sidecar-secret-token' }),
      fetch: fetchMock,
    })

    const capturedError = await connector
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedError).toBeInstanceOf(Error)

    const thrownError = capturedError as Error
    expect(thrownError.message).toBe('cliproxy_sidecar_start_failed')

    const serializedError = JSON.stringify({
      name: thrownError.name,
      message: thrownError.message,
      stack: thrownError.stack,
      cause: 'cause' in thrownError ? (thrownError as Error & { cause?: unknown }).cause : undefined,
      ...Object.fromEntries(Object.entries(thrownError as Error & Record<string, unknown>)),
    })

    expect(serializedError).not.toContain('raw-secret')
    expect(serializedError).not.toContain('sidecar-secret-token')
    expect(serializedError).not.toContain(authorizationUrl)
  })

  test('service sanitizes sidecar raw errors and does not create a pending session on failure', async () => {
    let createSessionCallCount = 0
    const connector = createCLIProxySidecarConnector({
      config: sidecarConfig,
      fetch: vi.fn(async () => createTextResponse({ status: 500, body: 'token=raw-secret apiKey=raw-key' })),
    })
    const service = createSupplierService({
      repository: createRepository({
        createConnectorSession: async (...args) => {
          createSessionCallCount += 1
          return createRepository().createConnectorSession(...args)
        },
      }),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.not.toThrow(/raw-secret|raw-key|token|apiKey/)
    expect(createSessionCallCount).toBe(0)
  })
})
