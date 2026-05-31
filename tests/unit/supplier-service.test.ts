import { describe, expect, test } from 'vitest'

import { ConnectorCompletionNotCompletedError, ConnectorCompletionUnknownError } from '@/modules/connector/supplier-connector'
import type { SupplierConnector } from '@/modules/connector/supplier-connector'
import {
  SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR,
  type SupplierRepository,
} from '@/modules/suppliers/supplier-repository'
import {
  assertSupplierStatusTransition,
  createSupplierService,
  toSupplierAccountView,
  type ReconcileConnectionCompletionBySessionIdRequest,
  type RefreshHealthByAccountIdRequest,
  type SupplierAccountRecord,
} from '@/modules/suppliers/supplier-service'

const baseSupplierAccount: SupplierAccountRecord = Object.freeze({
  id: 'supplier-account-1',
  connectorSessionId: '40000000-0000-0000-0000-000000000001',
  supplierUserId: 'supplier-user-1',
  provider: 'openai',
  planTier: null,
  accountLabel: 'Primary authorized account',
  connectorType: 'cliproxy_sidecar',
  authId: 'cliproxy-internal-account-1',
  connectorAccountRef: 'cliproxy-internal-account-1',
  encryptedCredentialRef: 'kms://supplier-account-1',
  routeWeight: 100,
  status: 'connected',
  healthState: 'healthy',
  lastHealthCheckAt: null,
  lastTokenRefreshAt: null,
  cooldownUntil: null,
  failureCountRecent: 0,
  latencyEwmaMs: null,
  createdAt: '2026-04-25T00:00:00.000Z',
  updatedAt: '2026-04-25T00:00:00.000Z',
  disabledAt: null,
})

function createRepository(overrides: Partial<SupplierRepository> = Object.freeze({})): SupplierRepository {
  const repository: SupplierRepository = {
    assertSupplierUserCanConnect: async () => undefined,
    createConnectorSession: async () =>
      Object.freeze({
        id: '40000000-0000-0000-0000-000000000001',
        supplierUserId: 'supplier-user-1',
        provider: 'openai' as const,
        connectorType: 'mock' as const,
        connectorSessionRef: 'connector-session-ref-1',
        authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
        status: 'pending' as const,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
        completionReservationToken: null,
        completionReservedUntil: null,
        completedAt: null,
      }),
    reserveConnectorSession: async () =>
      Object.freeze({
        id: '40000000-0000-0000-0000-000000000001',
        supplierUserId: 'supplier-user-1',
        provider: 'openai' as const,
        connectorType: 'mock' as const,
        connectorSessionRef: 'connector-session-ref-1',
        authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
        status: 'completing' as const,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
        completionReservationToken: 'reservation-token-1',
        completionReservedUntil: null,
        completedAt: null,
      }),
    reserveUnknownConnectorSession: async () =>
      Object.freeze({
        id: '40000000-0000-0000-0000-000000000001',
        supplierUserId: 'supplier-user-1',
        provider: 'openai' as const,
        connectorType: 'mock' as const,
        connectorSessionRef: 'connector-session-ref-1',
        authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
        status: 'completing' as const,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
        completionReservationToken: 'reservation-token-1',
        completionReservedUntil: null,
        completedAt: null,
      }),
    reserveUnknownConnectorSessionById: async () =>
      Object.freeze({
        id: '40000000-0000-0000-0000-000000000001',
        supplierUserId: 'supplier-user-1',
        provider: 'openai' as const,
        connectorType: 'mock' as const,
        connectorSessionRef: 'connector-session-ref-1',
        authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
        status: 'completing' as const,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: '2026-04-25T00:00:00.000Z',
        updatedAt: '2026-04-25T00:00:00.000Z',
        completionReservationToken: 'reservation-token-1',
        completionReservedUntil: null,
        completedAt: null,
      }),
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
    finalizeConnection: async () => baseSupplierAccount,
    findSupplierAccountById: async () => baseSupplierAccount,
    listSupplierAccountsByUserId: async () => [baseSupplierAccount],
    listAdminSupplierAccounts: async () => [baseSupplierAccount],
    updateAdminSupplierAccountPoolSettings: async () => baseSupplierAccount,
    deleteAdminSupplierAccount: async () => baseSupplierAccount,
    markSupplierHealthChecking: async () => baseSupplierAccount,
    updateSupplierHealth: async () => baseSupplierAccount,
  }

  return Object.freeze({ ...repository, ...overrides })
}

function createConnector(overrides: Partial<SupplierConnector> = Object.freeze({})): SupplierConnector {
  return Object.freeze({
    startConnection: async () =>
      Object.freeze({
        status: 'started' as const,
        connectorType: 'mock' as const,
        provider: 'openai' as const,
        authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
        connectorSessionRef: 'connector-session-ref-1',
        expiresAt: '2099-01-01T00:00:00.000Z',
      }),
    completeConnection: async () =>
      Object.freeze({
        status: 'connected' as const,
        provider: 'openai' as const,
        connectorType: 'cliproxy_sidecar' as const,
        connectorAccountRef: 'cliproxy-account-1',
        encryptedCredentialRef: 'kms://supplier-account-1',
        accountLabel: 'Primary authorized account',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    refreshHealth: async () =>
      Object.freeze({
        status: 'checked' as const,
        healthState: 'healthy' as const,
        supportedModels: Object.freeze(['gpt-5.5']),
        checkedAt: '2026-04-25T00:00:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      }),
    executeStreamingRequest: async function* () {
      yield* []
    },
    ...overrides,
  })
}

function serializeRejectionForRedactionAssertions(rejection: unknown): string {
  if (rejection instanceof Error) {
    const rejectionWithCause = rejection as Error & { cause?: unknown }
    const enumerableProps = Object.fromEntries(Object.entries(rejection).sort(([left], [right]) => left.localeCompare(right)))

    return JSON.stringify({
      ...enumerableProps,
      name: rejection.name,
      message: rejection.message,
      stack: rejection.stack,
      ...(rejectionWithCause.cause === undefined ? Object.freeze({}) : { cause: rejectionWithCause.cause }),
    })
  }

  if (rejection && typeof rejection === 'object') {
    return JSON.stringify(
      Object.fromEntries(Object.entries(rejection as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))),
    )
  }

  return JSON.stringify(rejection)
}

describe('supplier service', () => {
  test('session-id reconcile request only accepts the internal session id', () => {
    const request = { connectorSessionId: '40000000-0000-0000-0000-000000000001' } satisfies ReconcileConnectionCompletionBySessionIdRequest

    expect(Object.keys(request)).toEqual(['connectorSessionId'])
  })

  test('manual health refresh request only accepts internal supplier account id', () => {
    const request = { supplierAccountId: 'supplier-account-1' } satisfies RefreshHealthByAccountIdRequest

    expect(Object.keys(request)).toEqual(['supplierAccountId'])
  })

  test.each(['', '   ', 'not-a-uuid', '40000000-0000-0000-0000-000000000001 '])(
    'manual refresh fails fast with supplier_account_not_found for malformed account id %s',
    async (supplierAccountId) => {
      let findSupplierAccountByIdCallCount = 0
      let refreshHealthCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () => {
            findSupplierAccountByIdCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          refreshHealth: async () => {
            refreshHealthCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.refreshHealthByAccountId({ supplierAccountId })).rejects.toThrow('supplier_account_not_found')
      expect(findSupplierAccountByIdCallCount).toBe(0)
      expect(refreshHealthCallCount).toBe(0)
    },
  )

  test.each(['', '   ', '\n\t', 'supplier-account-1 ', ' 40000000-0000-0000-0000-000000000001'])(
    'user-scoped refresh fails fast with supplier_account_not_found for malformed account id %s',
    async (supplierAccountId) => {
      let findSupplierAccountByIdCallCount = 0
      let refreshHealthCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () => {
            findSupplierAccountByIdCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          refreshHealth: async () => {
            refreshHealthCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId })).rejects.toThrow('supplier_account_not_found')
      expect(findSupplierAccountByIdCallCount).toBe(0)
      expect(refreshHealthCallCount).toBe(0)
    },
  )

  test.each([
    'supplier-account\u0000-1',
    'supplier-account‎-1',
    'supplier-account -1',
    'supplier-account -1',
    'a'.repeat(257),
  ])(
    'user-scoped refresh fails fast for account id containing control/format/separator chars or unreasonable length %j',
    async (supplierAccountId) => {
      let findSupplierAccountByIdCallCount = 0
      let refreshHealthCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () => {
            findSupplierAccountByIdCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          refreshHealth: async () => {
            refreshHealthCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId })).rejects.toThrow('supplier_account_not_found')
      expect(findSupplierAccountByIdCallCount).toBe(0)
      expect(refreshHealthCallCount).toBe(0)
    },
  )

  test.each(['supplier-account-1', '40000000-0000-0000-0000-000000000001'])(
    'user-scoped refresh still allows existing valid account id formats (%s)',
    async (supplierAccountId) => {
      let findSupplierAccountByIdCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () => {
            findSupplierAccountByIdCallCount += 1
            return null
          },
        }),

        connector: createConnector(),
      })

      await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId })).rejects.toThrow('supplier_account_not_found')
      expect(findSupplierAccountByIdCallCount).toBe(1)
    },
  )

  test('allows the expected connection and health-check status path', () => {
    expect(() => assertSupplierStatusTransition('pending_connection', 'connected')).not.toThrow()
    expect(() => assertSupplierStatusTransition('connected', 'health_checking')).not.toThrow()
    expect(() => assertSupplierStatusTransition('health_checking', 'active')).not.toThrow()
  })

  test('rejects activating an account before connection and health check', () => {
    expect(() => assertSupplierStatusTransition('pending_connection', 'active')).toThrow('invalid_supplier_status_transition')
  })

  test('fails closed when start connection connector is unavailable', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured' }),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
  })

  test('redacts connector start errors before propagation', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () => {
          throw new Error('raw connector token secret')
        },
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
  })

  test('rejects unsafe connector authorization URLs', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'javascript:alert(1)',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
          }),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('rejects connector authorization URLs outside configured allowlist', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://evil.example.com/oauth',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
          }),
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('rejects connector authorization URLs on blocked sidecar management paths', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://connect.example.com/api/management/oauth/callback',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
          }),
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'cliproxy_management_endpoint_not_public',
    )
  })

  test('allows connector authorization URLs from configured allowlist', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://connect.example.com/oauth',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
          }),
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl: 'https://connect.example.com/oauth',
    })
  })

  test('startConnection rejects connector results with marketplace financial truth', async () => {
    type StartedConnectionWithFinancialTruth = Awaited<ReturnType<SupplierConnector['startConnection']>> &
      Readonly<{
        amount: number
      }>

    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://connect.example.com/oauth',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
            amount: 10,
          } satisfies StartedConnectionWithFinancialTruth),
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).rejects.toThrow(
      'connector_result_contains_marketplace_financial_truth',
    )
  })

  test('startConnection persists and returns only safe started-session fields against adversarial connector extras', async () => {
    type StartedConnectionWithAdversarialFields = Awaited<ReturnType<SupplierConnector['startConnection']>> &
      Readonly<{
        connectorAccountRef: string
        encryptedCredentialRef: string
      }>

    const privateConnectorAccountRef = 'sidecar://private/account/ref-start-1'
    const privateEncryptedCredentialRef = "kms://private/credential/ref-start-1-🔥-';DROP TABLE creds;"
    let persistedSessionInput: Parameters<SupplierRepository['createConnectorSession']>[0] | null = null

    const service = createSupplierService({
      repository: createRepository({
        createConnectorSession: async (input) => {
          persistedSessionInput = input

          return Object.freeze({
            id: '40000000-0000-0000-0000-000000000001',
            supplierUserId: 'supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'cliproxy_sidecar' as const,
            connectorSessionRef: 'connector-session-ref-1',
            authorizationUrl: 'https://connect.example.com/oauth',
            status: 'pending' as const,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: null,
            completionReservedUntil: null,
            completedAt: null,
          })
        },
      }),
      connector: createConnector({
        startConnection: async () => {
          const connectorResult = Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://connect.example.com/oauth',
            connectorSessionRef: 'connector-session-ref-1',
            expiresAt: '2099-01-01T00:00:00.000Z',
            connectorAccountRef: privateConnectorAccountRef,
            encryptedCredentialRef: privateEncryptedCredentialRef,
          } satisfies StartedConnectionWithAdversarialFields)

          return connectorResult
        },
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const result = await service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
    const serializedResult = JSON.stringify(result)
    const serializedPersistedInput = JSON.stringify(persistedSessionInput)

    expect(result).toEqual({
      status: 'started',
      connectorType: 'cliproxy_sidecar',
      provider: 'openai',
      authorizationUrl: 'https://connect.example.com/oauth',
      connectorSessionRef: 'connector-session-ref-1',
      expiresAt: '2099-01-01T00:00:00.000Z',
    })
    expect(persistedSessionInput).toMatchObject({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorType: 'cliproxy_sidecar',
      connectorSessionRef: 'connector-session-ref-1',
      authorizationUrl: 'https://connect.example.com/oauth',
      expiresAt: '2099-01-01T00:00:00.000Z',
    })

    const forbiddenTokens = ['connectorAccountRef', 'encryptedCredentialRef', privateConnectorAccountRef, privateEncryptedCredentialRef, 'kms://']

    for (const forbiddenToken of forbiddenTokens) {
      expect(serializedResult).not.toContain(forbiddenToken)
      expect(serializedPersistedInput).not.toContain(forbiddenToken)
    }
  })

  test('startConnection redacts connector errors containing credential/account references', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        startConnection: async () => {
          throw new Error(
            "connector_start_failed connectorAccountRef=sidecar-private-ref-start-2 encryptedCredentialRef=kms://credential-private-start-2 rawCredential=fake-credential-sentinel-start-2",
          )
        },
      }),
    })

    const rejection = await service
      .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toMatch(
      /connectorAccountRef|encryptedCredentialRef|sidecar-private-ref-start-2|kms:\/\/credential-private-start-2|fake-credential-sentinel-start-2/,
    )
  })

  test.each([
    {
      caseName: 'blank connectorSessionRef',
      connectorSessionRef: '   ',
      expiresAt: '2099-01-01T00:00:00.000Z',
      leakedValue: null,
    },
    {
      caseName: 'overlong connectorSessionRef',
      connectorSessionRef: 'a'.repeat(513),
      expiresAt: '2099-01-01T00:00:00.000Z',
      leakedValue: 'a'.repeat(513),
    },
    {
      caseName: 'connectorSessionRef with control/format/line separator',
      connectorSessionRef: 'valid ref⁠',
      expiresAt: '2099-01-01T00:00:00.000Z',
      leakedValue: 'valid ref⁠',
    },
    {
      caseName: 'invalid expiresAt',
      connectorSessionRef: 'connector-session-ref-valid-start-1',
      expiresAt: 'not-a-valid-iso-timestamp',
      leakedValue: 'not-a-valid-iso-timestamp',
    },
    {
      caseName: 'calendar-invalid overflow expiresAt',
      connectorSessionRef: 'connector-session-ref-valid-start-1',
      expiresAt: '2026-02-30T00:00:00Z',
      leakedValue: '2026-02-30T00:00:00Z',
    },
  ])(
    'startConnection fails closed for malformed started payload ($caseName), skips session creation, and redacts outward error',
    async ({ connectorSessionRef, expiresAt, leakedValue }) => {
      let createConnectorSessionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          createConnectorSession: async () => {
            createConnectorSessionCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          startConnection: async () =>
            Object.freeze({
              status: 'started' as const,
              connectorType: 'cliproxy_sidecar' as const,
              provider: 'openai' as const,
              authorizationUrl: 'https://connect.example.com/oauth',
              connectorSessionRef,
              expiresAt,
            }),
        }),
        authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
      })

      const rejection = await service
        .startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })
        .then(() => null)
        .catch((error: unknown) => error)

      expect(rejection).not.toBeNull()
      expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
      expect(createConnectorSessionCallCount).toBe(0)

      const serialized = serializeRejectionForRedactionAssertions(rejection)
      if (leakedValue !== null) {
        expect(serialized).not.toContain(leakedValue)
      }
    },
  )

  test.each([
    '2099-01-01T00:00:00.1Z',
    '2099-01-01T00:00:00.12Z',
    '2099-01-01T00:00:00.123456+08:00',
    '2099-01-01T00:00:00.123456789-05:30',
  ])('startConnection accepts valid expiresAt with supported fractional precision (%s)', async (expiresAt) => {
    let createConnectorSessionCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        createConnectorSession: async () => {
          createConnectorSessionCallCount += 1
          return Object.freeze({
            id: '40000000-0000-0000-0000-000000000001',
            supplierUserId: 'supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'cliproxy_sidecar' as const,
            connectorSessionRef: 'connector-session-ref-valid-start-1',
            authorizationUrl: 'https://connect.example.com/oauth',
            status: 'pending' as const,
            expiresAt,
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: null,
            completionReservedUntil: null,
            completedAt: null,
          })
        },
      }),
      connector: createConnector({
        startConnection: async () =>
          Object.freeze({
            status: 'started' as const,
            connectorType: 'cliproxy_sidecar' as const,
            provider: 'openai' as const,
            authorizationUrl: 'https://connect.example.com/oauth',
            connectorSessionRef: 'connector-session-ref-valid-start-1',
            expiresAt,
          }),
      }),
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      status: 'started',
      connectorType: 'cliproxy_sidecar',
      provider: 'openai',
      connectorSessionRef: 'connector-session-ref-valid-start-1',
      expiresAt,
    })
    expect(createConnectorSessionCallCount).toBe(1)
  })

  test('marks reserved connector session failed when completion provider mismatches request and never finalizes', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    let finalizeConnectionCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
        finalizeConnection: async () => {
          finalizeConnectionCallCount += 1
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        completeConnection: async () =>
          ({
            status: 'connected',
            provider: 'anthropic',
            connectorType: 'cliproxy_sidecar',
            connectorAccountRef: 'cliproxy-account-1',
            encryptedCredentialRef: 'kms://supplier-account-1',
            accountLabel: 'Primary authorized account',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }) as unknown as Awaited<ReturnType<SupplierConnector['completeConnection']>>,
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(finalizeConnectionCallCount).toBe(0)
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test('marks reserved connector session failed when completion connector type is not cliproxy_sidecar and never finalizes', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    let finalizeConnectionCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
        finalizeConnection: async () => {
          finalizeConnectionCallCount += 1
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        completeConnection: async () =>
          Object.freeze({
            status: 'connected' as const,
            provider: 'openai' as const,
            // Intentionally malformed connector result crossing trust boundary.
            connectorType: 'mock' as unknown as 'cliproxy_sidecar',
            connectorAccountRef: 'cliproxy-account-1',
            encryptedCredentialRef: 'kms://supplier-account-1',
            accountLabel: 'Primary authorized account',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(finalizeConnectionCallCount).toBe(0)
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test.each([
    {
      caseName: 'blank connectorAccountRef',
      connectorAccountRef: '   ',
      encryptedCredentialRef: 'kms://credential-valid-1',
      accountLabel: 'Primary authorized account',
      leakedValue: null,
    },
    {
      caseName: 'overlong encryptedCredentialRef',
      connectorAccountRef: 'cliproxy-account-valid-1',
      encryptedCredentialRef: 'e'.repeat(513),
      accountLabel: 'Primary authorized account',
      leakedValue: 'e'.repeat(513),
    },
    {
      caseName: 'accountLabel containing disallowed line separator',
      connectorAccountRef: 'cliproxy-account-valid-2',
      encryptedCredentialRef: 'kms://credential-valid-2',
      accountLabel: 'Primary authorized account',
      leakedValue: 'Primary authorized account',
    },
  ])(
    'fails closed for malformed completion payload ($caseName), never finalizes, and redacts outward error',
    async ({ connectorAccountRef, encryptedCredentialRef, accountLabel, leakedValue }) => {
      let failedSessionId: string | null = null
      let unknownSessionId: string | null = null
      let finalizeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
            unknownSessionId = connectorSessionId
          },
          failConnectorSession: async (connectorSessionId) => {
            failedSessionId = connectorSessionId
          },
          finalizeConnection: async () => {
            finalizeConnectionCallCount += 1
            return baseSupplierAccount
          },
        }),
        connector: createConnector({
          completeConnection: async () =>
            Object.freeze({
              status: 'connected' as const,
              provider: 'openai' as const,
              connectorType: 'cliproxy_sidecar' as const,
              connectorAccountRef,
              encryptedCredentialRef,
              accountLabel,
              connectedAt: '2026-04-25T00:00:00.000Z',
            }),
        }),
      })

      const rejection = await service
        .completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' })
        .then(() => null)
        .catch((error: unknown) => error)

      expect(rejection).not.toBeNull()
      expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })

      const serializedRejection = serializeRejectionForRedactionAssertions(rejection)
      if (leakedValue !== null) {
        expect(serializedRejection).not.toContain(leakedValue)
      }
      expect(serializedRejection).not.toContain('completion_unknown')
      expect(serializedRejection).not.toContain('supplier_connector_completion_unknown')

      expect(finalizeConnectionCallCount).toBe(0)
      expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
      expect(unknownSessionId).toBeNull()
    },
  )

  test.each([
    {
      caseName: 'connectorAccountRef is null',
      completionResult: Object.freeze({
        status: 'connected' as const,
        provider: 'openai' as const,
        connectorType: 'cliproxy_sidecar' as const,
        connectorAccountRef: null,
        encryptedCredentialRef: 'kms://credential-valid-3',
        accountLabel: 'Primary authorized account',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    },
    {
      caseName: 'encryptedCredentialRef is number',
      completionResult: Object.freeze({
        status: 'connected' as const,
        provider: 'openai' as const,
        connectorType: 'cliproxy_sidecar' as const,
        connectorAccountRef: 'cliproxy-account-valid-3',
        encryptedCredentialRef: 12345,
        accountLabel: 'Primary authorized account',
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    },
    {
      caseName: 'accountLabel is object',
      completionResult: Object.freeze({
        status: 'connected' as const,
        provider: 'openai' as const,
        connectorType: 'cliproxy_sidecar' as const,
        connectorAccountRef: 'cliproxy-account-valid-4',
        encryptedCredentialRef: 'kms://credential-valid-4',
        accountLabel: Object.freeze({ label: 'Primary authorized account' }),
        connectedAt: '2026-04-25T00:00:00.000Z',
      }),
    },
  ])(
    'fails closed for non-string completion fields at runtime ($caseName), marks failed, and avoids completion_unknown',
    async ({ completionResult }) => {
      let failedSessionId: string | null = null
      let unknownSessionId: string | null = null
      let finalizeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
            unknownSessionId = connectorSessionId
          },
          failConnectorSession: async (connectorSessionId) => {
            failedSessionId = connectorSessionId
          },
          finalizeConnection: async () => {
            finalizeConnectionCallCount += 1
            return baseSupplierAccount
          },
        }),
        connector: createConnector({
          completeConnection: async () => completionResult as unknown as Awaited<ReturnType<SupplierConnector['completeConnection']>>,
        }),
      })

      const rejection = await service
        .completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' })
        .then(() => null)
        .catch((error: unknown) => error)

      expect(rejection).not.toBeNull()
      expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
      expect(finalizeConnectionCallCount).toBe(0)
      expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
      expect(unknownSessionId).toBeNull()

      const serializedRejection = serializeRejectionForRedactionAssertions(rejection)
      expect(serializedRejection).not.toContain('completion_unknown')
      expect(serializedRejection).not.toContain('supplier_connector_completion_unknown')
      expect(serializedRejection).not.toContain('TypeError')
    },
  )

  test('marks reserved connector session failed when connector completion definitively fails', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured' }),
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test('marks reserved connector session retryable when connector completion is not completed yet', async () => {
    let failedSessionId: string | null = null
    let retryableSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        markConnectorSessionCompletionRetryable: async (connectorSessionId) => {
          retryableSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new ConnectorCompletionNotCompletedError()
        },
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(retryableSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
    expect(failedSessionId).toBeNull()
  })

  test('marks plain not-completed sentinel text failed instead of retryable', async () => {
    let failedSessionId: string | null = null
    let retryableSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        markConnectorSessionCompletionRetryable: async (connectorSessionId) => {
          retryableSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error('supplier_connector_completion_not_completed')
        },
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(retryableSessionId).toBeNull()
    expect(unknownSessionId).toBeNull()
  })

  test('marks reserved connector session completion_unknown when connector completion is ambiguous', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new ConnectorCompletionUnknownError()
        },
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('marks reserved connector session completion_unknown when DB finalization fails after sidecar success', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
        finalizeConnection: async () => {
          throw new Error('db_finalize_failed connectorAccountRef=sidecar-account-1 encryptedCredentialRef=kms://credential-ref-1')
        },
      }),
      connector: createConnector(),
    })

    const completion = service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' })

    await expect(completion).rejects.toThrow('supplier_connector_operation_failed')
    await expect(completion).rejects.not.toThrow(/sidecar-account-1|kms:\/\/credential-ref-1|connectorAccountRef|encryptedCredentialRef/)
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('reconciles a completion_unknown session through idempotent completion', async () => {
    let reservedUnknown = false
    const service = createSupplierService({
      repository: createRepository({
        reserveUnknownConnectorSession: async () => {
          reservedUnknown = true
          return Object.freeze({
            id: '40000000-0000-0000-0000-000000000001',
            supplierUserId: 'supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'mock' as const,
            connectorSessionRef: 'connector-session-ref-1',
            authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
            status: 'completing' as const,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: 'reconcile-reservation-token-1',
            completionReservedUntil: null,
            completedAt: null,
          })
        },
      }),
      connector: createConnector(),
    })

    await expect(
      service.reconcileConnectionCompletion({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).resolves.toMatchObject({ account: { id: 'supplier-account-1', accountLabel: 'Primary authorized account' } })
    expect(reservedUnknown).toBe(true)
  })

  test.each(['', '   ', '\n\t'])(
    'completeConnection fails closed for blank connectorSessionRef %j before reserve/connector calls',
    async (connectorSessionRef) => {
      let reserveConnectorSessionCallCount = 0
      let completeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          reserveConnectorSession: async () => {
            reserveConnectorSessionCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          completeConnection: async () => {
            completeConnectionCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef })).rejects.toThrow(
        'supplier_connector_session_not_found',
      )
      expect(reserveConnectorSessionCallCount).toBe(0)
      expect(completeConnectionCallCount).toBe(0)
    },
  )

  test.each(['a'.repeat(513), 'valid\r\nref', 'valid‮ref', 'valid ref'])(
    'completeConnection fails closed for malformed connectorSessionRef %j before reserve/connector calls',
    async (connectorSessionRef) => {
      let reserveConnectorSessionCallCount = 0
      let completeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          reserveConnectorSession: async () => {
            reserveConnectorSessionCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          completeConnection: async () => {
            completeConnectionCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef })).rejects.toThrow(
        'supplier_connector_session_not_found',
      )
      expect(reserveConnectorSessionCallCount).toBe(0)
      expect(completeConnectionCallCount).toBe(0)
    },
  )

  test.each(['', '   ', '\n\t'])(
    'reconcileConnectionCompletion fails closed for blank connectorSessionRef %j before reserve/connector calls',
    async (connectorSessionRef) => {
      let reserveUnknownConnectorSessionCallCount = 0
      let completeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          reserveUnknownConnectorSession: async () => {
            reserveUnknownConnectorSessionCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          completeConnection: async () => {
            completeConnectionCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(
        service.reconcileConnectionCompletion({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef }),
      ).rejects.toThrow('supplier_connector_session_not_found')
      expect(reserveUnknownConnectorSessionCallCount).toBe(0)
      expect(completeConnectionCallCount).toBe(0)
    },
  )

  test.each(['a'.repeat(513), 'valid\r\nref', 'valid‮ref', 'valid ref'])(
    'reconcileConnectionCompletion fails closed for malformed connectorSessionRef %j before reserve/connector calls',
    async (connectorSessionRef) => {
      let reserveUnknownConnectorSessionCallCount = 0
      let completeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          reserveUnknownConnectorSession: async () => {
            reserveUnknownConnectorSessionCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          completeConnection: async () => {
            completeConnectionCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(
        service.reconcileConnectionCompletion({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef }),
      ).rejects.toThrow('supplier_connector_session_not_found')
      expect(reserveUnknownConnectorSessionCallCount).toBe(0)
      expect(completeConnectionCallCount).toBe(0)
    },
  )

  test('keeps reconcile ambiguity in completion_unknown instead of marking failed', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new ConnectorCompletionUnknownError()
        },
      }),
    })

    await expect(
      service.reconcileConnectionCompletion({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('reconciles completion_unknown by session id using derived session fields', async () => {
    let reservedConnectorSessionId: string | null = null
    let completionRequest: Parameters<SupplierConnector['completeConnection']>[0] | null = null
    const service = createSupplierService({
      repository: createRepository({
        reserveUnknownConnectorSessionById: async (connectorSessionId) => {
          reservedConnectorSessionId = connectorSessionId
          return Object.freeze({
            id: '40000000-0000-0000-0000-000000000001',
            supplierUserId: 'derived-supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'mock' as const,
            connectorSessionRef: 'derived-connector-session-ref-1',
            authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
            status: 'completing' as const,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: 'reconcile-reservation-token-1',
            completionReservedUntil: null,
            completedAt: null,
          })
        },
        finalizeConnection: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            supplierUserId: input.account.supplierUserId,
            connectorSessionId: input.connectorSessionId,
            accountLabel: input.account.accountLabel,
            connectorAccountRef: input.account.connectorAccountRef,
            encryptedCredentialRef: input.account.encryptedCredentialRef,
          }),
      }),
      connector: createConnector({
        completeConnection: async (request) => {
          completionRequest = request
          return Object.freeze({
            status: 'connected' as const,
            provider: 'openai' as const,
            connectorType: 'cliproxy_sidecar' as const,
            connectorAccountRef: 'secret-sidecar-account-by-id',
            encryptedCredentialRef: 'kms://secret-credential-by-id',
            accountLabel: 'Manual Reconciled Account',
            connectedAt: '2026-04-25T00:00:00.000Z',
          })
        },
      }),
    })

    const reconciled = await service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })

    expect(reservedConnectorSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(completionRequest).toEqual({
      supplierUserId: 'derived-supplier-user-1',
      provider: 'openai',
      connectorSessionRef: 'derived-connector-session-ref-1',
    })
    expect(reconciled.account).toMatchObject({ supplierUserId: 'derived-supplier-user-1', accountLabel: 'Manual Reconciled Account' })
    expect(JSON.stringify(reconciled.account)).not.toMatch(/secret-sidecar-account-by-id|kms:\/\/secret-credential-by-id|connectorAccountRef|encryptedCredentialRef|derived-connector-session-ref-1/)
  })

  test('completeConnection returns a safe account view without leaking connector-private refs', async () => {
    const rawCredentialValue = "fake-test-credential-not-a-real-secret-🔥-';DROP TABLE credentials;"
    const privateConnectorAccountRef = 'private-sidecar-account-ref-42'
    const privateConnectorSessionRef = 'private-connector-session-ref-42'
    const privateConnectorSessionId = '40000000-0000-0000-0000-000000000042'
    const service = createSupplierService({
      repository: createRepository({
        reserveConnectorSession: async () =>
          Object.freeze({
            id: privateConnectorSessionId,
            supplierUserId: 'supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'mock' as const,
            connectorSessionRef: privateConnectorSessionRef,
            authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
            status: 'completing' as const,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: 'completion-reservation-token-42',
            completionReservedUntil: null,
            completedAt: null,
          }),
        finalizeConnection: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            connectorSessionId: input.connectorSessionId,
            connectorAccountRef: input.account.connectorAccountRef,
            encryptedCredentialRef: input.account.encryptedCredentialRef,
            accountLabel: 'Safe completeConnection account',
          }),
      }),
      connector: createConnector({
        completeConnection: async () =>
          Object.freeze({
            status: 'connected' as const,
            provider: 'openai' as const,
            connectorType: 'cliproxy_sidecar' as const,
            connectorAccountRef: privateConnectorAccountRef,
            encryptedCredentialRef: rawCredentialValue,
            accountLabel: 'Safe completeConnection account',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
      }),
    })

    const first = await service.completeConnection({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: privateConnectorSessionRef,
    })
    const second = await service.completeConnection({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: privateConnectorSessionRef,
    })

    const serialized = JSON.stringify(first.account)

    expect(first.account).toMatchObject({
      id: 'supplier-account-1',
      supplierUserId: 'supplier-user-1',
      accountLabel: 'Safe completeConnection account',
      connectorType: 'cliproxy_sidecar',
      status: 'connected',
    })
    const forbiddenTokens = [
      'connectorAccountRef',
      'encryptedCredentialRef',
      'connectorSessionRef',
      'connectorSessionId',
      'completionReservationToken',
      privateConnectorAccountRef,
      privateConnectorSessionRef,
      rawCredentialValue,
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(serialized).not.toContain(forbiddenToken)
    }
    expect(Object.isFrozen(first.account)).toBe(true)
    expect(first.account).not.toBe(second.account)
  })

  test('completeConnection projects adversarial finalized account into safe frozen SupplierAccountView', async () => {
    const privateConnectorAccountRef = 'adversarial-sidecar-account-ref-complete-88'
    const privateEncryptedCredentialRef = "kms://adversarial-credential-ref-complete-88-🔥-';DROP TABLE creds;"
    const privateCredentialRef = 'credentialRef=raw-credential-ref-complete-88'
    const privateConnectorSessionRef = 'adversarial-connector-session-ref-complete-88'
    const rawTokenText = 'raw_token_text=tok_live_complete_88'
    const kmsBait = 'kms://bait/completeConnection-88'

    const service = createSupplierService({
      repository: createRepository({
        finalizeConnection: async () => {
          const finalizedAccountBase = {
            ...baseSupplierAccount,
            accountLabel: 'Adversarial finalize output',
            connectorAccountRef: privateConnectorAccountRef,
            encryptedCredentialRef: privateEncryptedCredentialRef,
          } satisfies SupplierAccountRecord

          return Object.freeze({
            ...finalizedAccountBase,
            credentialRef: privateCredentialRef,
            connectorSessionRef: privateConnectorSessionRef,
            rawTokenText,
            kmsBait,
          })
        },
      }),
      connector: createConnector({
        completeConnection: async () =>
          Object.freeze({
            status: 'connected' as const,
            provider: 'openai' as const,
            connectorType: 'cliproxy_sidecar' as const,
            connectorAccountRef: privateConnectorAccountRef,
            encryptedCredentialRef: privateEncryptedCredentialRef,
            accountLabel: 'Adversarial finalize output',
            connectedAt: '2026-04-25T00:00:00.000Z',
          }),
      }),
    })

    const result = await service.completeConnection({
      supplierUserId: 'supplier-user-1',
      provider: 'openai',
      connectorSessionRef: 'connector-session-ref-1',
    })

    const serialized = JSON.stringify(result.account)
    const safeAccountViewKeys = [
      'id',
      'supplierUserId',
      'provider',
      'planTier',
      'accountLabel',
      'connectorType',
      'status',
      'healthState',
      'lastHealthCheckAt',
      'lastTokenRefreshAt',
      'cooldownUntil',
      'failureCountRecent',
      'latencyEwmaMs',
      'createdAt',
      'updatedAt',
      'disabledAt',
    ]

    expect(Object.isFrozen(result.account)).toBe(true)
    expect(result.account.accountLabel).toBe('Adversarial finalize output')
    expect(Object.keys(result.account).sort()).toEqual([...safeAccountViewKeys].sort())
    expect(serialized).not.toMatch(/connectorAccountRef|encryptedCredentialRef|credentialRef|connectorSessionRef|rawTokenText|kms:\/\//)
    expect(serialized).not.toContain(privateConnectorAccountRef)
    expect(serialized).not.toContain(privateEncryptedCredentialRef)
    expect(serialized).not.toContain(privateCredentialRef)
    expect(serialized).not.toContain(privateConnectorSessionRef)
    expect(serialized).not.toContain(rawTokenText)
    expect(serialized).not.toContain(kmsBait)
  })

  test.each(['not-a-session-id', '', '   ', '40000000-0000-0000-0000-000000000001 '])(
    'does not query repository or call connector completion for malformed session id %s',
    async (connectorSessionId) => {
      let reserveByIdCallCount = 0
      let completeConnectionCallCount = 0
      const service = createSupplierService({
        repository: createRepository({
          reserveUnknownConnectorSessionById: async () => {
            reserveByIdCallCount += 1
            throw new Error('repository_should_not_be_called')
          },
        }),
        connector: createConnector({
          completeConnection: async () => {
            completeConnectionCallCount += 1
            throw new Error('connector_should_not_be_called')
          },
        }),
      })

      await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId })).rejects.toThrow('supplier_connector_session_not_found')
      expect(reserveByIdCallCount).toBe(0)
      expect(completeConnectionCallCount).toBe(0)
    },
  )

  test('does not call connector completion when session id is not reservable', async () => {
    let completeConnectionCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        reserveUnknownConnectorSessionById: async () => {
          throw new Error('supplier_connector_session_not_found')
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          completeConnectionCallCount += 1
          throw new Error('connector_should_not_be_called')
        },
      }),
    })

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
    expect(completeConnectionCallCount).toBe(0)
  })

  test('keeps session-id reconcile ambiguity in completion_unknown and calls connector once', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    let completeConnectionCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          completeConnectionCallCount += 1
          throw new ConnectorCompletionUnknownError()
        },
      }),
    })

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(completeConnectionCallCount).toBe(1)
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('session-id reconcile keeps plain unknown sentinel text on failed path', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error('supplier_connector_completion_unknown')
        },
      }),
    })

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test('session-id reconcile does not map token-containing extended error text to completion_unknown', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const privateConnectorSessionRef = 'private-connector-session-ref-equivalent-unknown'
    const privateReservationToken = 'private-reservation-token-equivalent-unknown'
    const service = createSupplierService({
      repository: createRepository({
        reserveUnknownConnectorSessionById: async () =>
          Object.freeze({
            id: '40000000-0000-0000-0000-000000000001',
            supplierUserId: 'supplier-user-1',
            provider: 'openai' as const,
            connectorType: 'mock' as const,
            connectorSessionRef: privateConnectorSessionRef,
            authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
            status: 'completing' as const,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-04-25T00:00:00.000Z',
            updatedAt: '2026-04-25T00:00:00.000Z',
            completionReservationToken: privateReservationToken,
            completionReservedUntil: null,
            completedAt: null,
          }),
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error(
            `supplier_connector_completion_unknown connectorSessionRef=${privateConnectorSessionRef} completionReservationToken=${privateReservationToken}`,
          )
        },
      }),
    })

    const rejection = await service
      .reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toMatch(/connectorSessionRef|completionReservationToken|private-connector-session-ref-equivalent-unknown|private-reservation-token-equivalent-unknown/)
  })

  test('session-id reconcile maps wrapped ConnectorCompletionUnknownError to completion_unknown', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error('wrapped connector completion failed', { cause: new ConnectorCompletionUnknownError() })
        },
      }),
    })

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('session-id reconcile maps typed unknown error nested in AggregateError cause chain to completion_unknown', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error('wrapped aggregate failure', {
            cause: new AggregateError([new ConnectorCompletionUnknownError()], 'aggregate wrapper'),
          })
        },
      }),
    })

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(unknownSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(failedSessionId).toBeNull()
  })

  test('session-id reconcile keeps >32-node unknown sentinel cause chain on failed path', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          const chainLength = 40
          let nestedError: Error = new Error('supplier_connector_completion_unknown')

          for (let index = 0; index < chainLength; index += 1) {
            nestedError = new Error(`wrapped-depth-${index}`, { cause: nestedError })
          }

          throw nestedError
        },
      }),
    })

    const rejection = await service
      .reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test('session-id reconcile terminates deterministic cycle traversal without unknown sentinel on failed path', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          const firstError: Error & { cause?: unknown } = new Error('cycle-first')
          const secondError: Error & { cause?: unknown } = new Error('cycle-second')
          firstError.cause = secondError
          secondError.cause = firstError

          throw new Error('cycle-wrapper', { cause: firstError })
        },
      }),
    })

    const rejection = await service
      .reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()
  })

  test('session-id reconcile keeps wrapped extended unknown text on failed path and redacts token text', async () => {
    let failedSessionId: string | null = null
    let unknownSessionId: string | null = null
    const privateTokenText = 'private-token-text-wrapped-extended-error'
    const service = createSupplierService({
      repository: createRepository({
        markConnectorSessionCompletionUnknown: async (connectorSessionId) => {
          unknownSessionId = connectorSessionId
        },
        failConnectorSession: async (connectorSessionId) => {
          failedSessionId = connectorSessionId
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw new Error('wrapped completion failed', {
            cause: new Error(`supplier_connector_completion_unknown token=${privateTokenText}`),
          })
        },
      }),
    })

    const rejection = await service
      .reconcileConnectionCompletionBySessionId({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(failedSessionId).toBe('40000000-0000-0000-0000-000000000001')
    expect(unknownSessionId).toBeNull()

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toContain(privateTokenText)
  })

  test('preserves connector completion error when session cleanup fails', async () => {
    const service = createSupplierService({
      repository: createRepository({
        failConnectorSession: async () => {
          throw new Error('cleanup_failed')
        },
      }),
      connector: createConnector({
        completeConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured' }),
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'supplier_connector_operation_failed' }), expect.objectContaining({ message: 'supplier_cleanup_operation_failed' })],
    })
  })

  test('redacts connector completion errors before cleanup handling', async () => {
    const service = createSupplierService({
      repository: createRepository({
        failConnectorSession: async () => {
          throw 'cleanup_failed'
        },
      }),
      connector: createConnector({
        completeConnection: async () => {
          throw 'connector_failed_with_token_secret'
        },
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'supplier_connector_operation_failed' }), expect.objectContaining({ message: 'supplier_cleanup_operation_failed' })],
    })
  })

  test('maps cooldown and unhealthy health states to account statuses', async () => {
    const updatedStatuses: string[] = []
    const expectedStatuses: string[] = []
    const repository = createRepository({
      markSupplierHealthChecking: async (_id, expectedStatus) => {
        expectedStatuses.push(expectedStatus)
        return baseSupplierAccount
      },
      updateSupplierHealth: async (input) => {
        expectedStatuses.push(input.expectedStatus)
        updatedStatuses.push(input.status)
        return baseSupplierAccount
      },
    })
    const cooldownService = createSupplierService({
      repository,
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'cooldown' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: '2026-04-25T00:05:00.000Z',
            safeMessage: 'Cooling down.',
          }),
      }),
    })
    const unhealthyService = createSupplierService({
      repository,
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'unhealthy' as const,
            supportedModels: Object.freeze([]),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
          }),
      }),
    })

    await expect(cooldownService.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })).resolves.toMatchObject({ safeMessage: 'Cooling down.' })
    await unhealthyService.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })

    expect(updatedStatuses).toEqual(['cooldown', 'error'])
    expect(expectedStatuses).toEqual(['connected', 'health_checking', 'connected', 'health_checking'])
  })

  test('passes internal connector account reference to health connector only', async () => {
    const refreshRequests: unknown[] = []
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        refreshHealth: async (request) => {
          refreshRequests.push(request)
          return Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
          })
        },
      }),
    })

    await service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })

    expect(refreshRequests).toEqual([
      {
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'cliproxy-internal-account-1',
        provider: 'openai',
      },
    ])
  })

  test('refreshHealth returns redacted safeMessage and safe immutable checked result for user-scoped request', async () => {
    const privateConnectorAccountRef = 'sidecar://account/private-health-ref-1'
    const privateCredentialRef = 'kms://credential/private-health-ref-1'
    const rawSupportedModels = ['gpt-5.5', 'gpt-4.1-mini']
    const refreshRequests: Array<Parameters<SupplierConnector['refreshHealth']>[0]> = []

    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        refreshHealth: async (request) => {
          refreshRequests.push(request)

          return Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: rawSupportedModels,
            checkedAt: '2026-04-25T00:10:00.000Z',
            lastTokenRefreshAt: '2026-04-25T00:09:00.000Z',
            cooldownUntil: null,
            safeMessage: 'token=raw-token-123 api_key=raw-key-abc connector_account_ref=private-ref-xyz',
          })
        },
      }),
    })

    const result = await service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })
    const serialized = JSON.stringify(result)

    rawSupportedModels.push('model-added-after-response')

    expect(refreshRequests).toEqual([
      {
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'cliproxy-internal-account-1',
        provider: 'openai',
      },
    ])
    expect(result).toMatchObject({
      status: 'checked',
      healthState: 'degraded',
      supportedModels: ['gpt-5.5', 'gpt-4.1-mini'],
      checkedAt: '2026-04-25T00:10:00.000Z',
      lastTokenRefreshAt: '2026-04-25T00:09:00.000Z',
      cooldownUntil: null,
      safeMessage: 'token=[redacted] api_key=[redacted] connector_account_ref=[redacted]',
    })
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result.supportedModels)).toBe(true)
    expect(result.supportedModels).not.toBe(rawSupportedModels)
    expect(result.supportedModels).toEqual(['gpt-5.5', 'gpt-4.1-mini'])

    const forbiddenTokens = [
      'connectorAccountRef',
      'encryptedCredentialRef',
      'credentialRef',
      privateConnectorAccountRef,
      privateCredentialRef,
      'cliproxy-internal-account-1',
      'kms://',
      'raw-token-123',
      'raw-key-abc',
      'private-ref-xyz',
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(serialized).not.toContain(forbiddenToken)
    }
  })

  test('manual refresh returns redacted safeMessage for checked connector result', async () => {
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            status: input.status,
            healthState: input.healthState,
            lastHealthCheckAt: input.checkedAt,
            lastTokenRefreshAt: input.lastTokenRefreshAt,
            cooldownUntil: input.cooldownUntil,
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
            cooldownUntil: null,
            safeMessage: 'token=raw123 api_key=abc connector_account_ref=private',
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    const serialized = JSON.stringify(result)

    expect(result).toMatchObject({
      account: { id: 'supplier-account-1', healthState: 'degraded', status: 'active' },
      safeMessage: 'token=[redacted] api_key=[redacted] connector_account_ref=[redacted]',
    })
    expect(serialized).not.toMatch(/raw123|abc|private/)
  })

  test('omits safeMessage when sanitized refreshHealth message is whitespace only', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage: '   ',
          }),
      }),
    })

    const result = await service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })

    expect(result).not.toHaveProperty('safeMessage')
  })

  test('omits safeMessage when sanitized refreshHealthByAccountId message is whitespace only', async () => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage: '   ',
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result).not.toHaveProperty('safeMessage')
  })

  test.each(['\u0000\u0007', '\u200E\u2060\u200F', ' \u200E\u0000\u2060 '])(
    'omits safeMessage when sanitized refreshHealthByAccountId message is control/format-only (%j)',
    async (safeMessage) => {
      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () =>
            Object.freeze({
              ...baseSupplierAccount,
              id: '40000000-0000-0000-0000-000000000001',
            }),
        }),
        connector: createConnector({
          refreshHealth: async () =>
            Object.freeze({
              status: 'checked' as const,
              healthState: 'healthy' as const,
              supportedModels: Object.freeze(['gpt-5.5']),
              checkedAt: '2026-04-25T00:00:00.000Z',
              lastTokenRefreshAt: null,
              cooldownUntil: null,
              safeMessage,
            }),
        }),
      })

      const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

      expect(result).not.toHaveProperty('safeMessage')
    },
  )

  test('normalizes refreshHealthByAccountId safeMessage boundaries and preserves scrubbed diagnostics', async () => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage: '\u0000\u200E token=raw-secret-123 api_key=raw-key-456 \u200F\u0001',
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    const serialized = JSON.stringify(result)

    expect(result.safeMessage).toBe('token=[redacted] api_key=[redacted]')
    expect(serialized).not.toContain('raw-secret-123')
    expect(serialized).not.toContain('raw-key-456')
  })

  test('redacts split safeMessage secrets after normalization without leaking raw values', async () => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage: 'to\u200Bken=raw-secret-123 api\u200B_key=raw-key-456',
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toBe('token=[redacted] api_key=[redacted]')
    expect(result.safeMessage).not.toContain('raw-secret-123')
    expect(result.safeMessage).not.toContain('raw-key-456')
  })

  test.each([
    {
      separatorName: 'NO-BREAK SPACE U+00A0',
      safeMessage: 'to ken=raw-secret-123',
      leakedValue: 'raw-secret-123',
    },
    {
      separatorName: 'EN SPACE U+2002',
      safeMessage: 'api _key=raw-key-456',
      leakedValue: 'raw-key-456',
    },
    {
      separatorName: 'NARROW NO-BREAK SPACE U+202F',
      safeMessage: 'api key=raw-key-789',
      leakedValue: 'raw-key-789',
    },
  ])('redacts split-secret alias using $separatorName in refreshHealthByAccountId safeMessage', async ({ safeMessage, leakedValue }) => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage,
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toContain('[redacted]')
    expect(result.safeMessage).not.toContain(leakedValue)
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-secret')
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-key')
  })

  test.each([
    'to ken=raw-secret-123',
    'api key=raw-key-456',
    'api _key=raw-key-789',
  ])('redacts ASCII-space split secret aliases in refreshHealthByAccountId safeMessage: %s', async (safeMessage) => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage,
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toContain('[redacted]')
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-secret')
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-key')
    expect(result.safeMessage).not.toContain('raw-secret-123')
    expect(result.safeMessage).not.toContain('raw-key-456')
    expect(result.safeMessage).not.toContain('raw-key-789')
  })

  test('literal [redacted] in safeMessage cannot force a branch that leaks split-secret raw values', async () => {
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage: '[redacted] to ken=raw-secret-branch-123 api key=raw-key-branch-456',
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toContain('[redacted]')
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-secret')
    expect(result.safeMessage?.toLowerCase()).not.toContain('raw-key')
    expect(result.safeMessage).not.toContain('raw-secret-branch-123')
    expect(result.safeMessage).not.toContain('raw-key-branch-456')
  })

  test('redacts broader ASCII split aliases in refreshHealthByAccountId safeMessage', async () => {
    const rawValues = Object.freeze([
      'raw-refresh-token-ascii-1',
      'raw-refresh-token-underscore-1',
      'raw-access-token-ascii-1',
      'raw-access-token-underscore-1',
      'raw-authorization-ascii-1',
      'raw-set-cookie-ascii-1',
      'raw-set-cookie-hyphen-1',
      'raw-x-api-key-ascii-1',
      'raw-x-api-key-underscore-1',
      'raw-completion-reserved-until-ascii-1',
      'raw-completion-reserved-until-underscore-1',
      'raw-completion-reserved-until-hyphen-1',
    ])
    const safeMessage = [
      `refresh token=${rawValues[0]}`,
      `refresh_token=${rawValues[1]}`,
      `access token=${rawValues[2]}`,
      `access_token=${rawValues[3]}`,
      `authorization=${rawValues[4]}`,
      `set cookie=${rawValues[5]}`,
      `set-cookie=${rawValues[6]}`,
      `x api key=${rawValues[7]}`,
      `x_api_key=${rawValues[8]}`,
      `completion reserved until=${rawValues[9]}`,
      `completion_reserved_until=${rawValues[10]}`,
      `completion-reserved-until=${rawValues[11]}`,
    ].join(' ')

    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage,
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toContain('refresh_token=[redacted]')
    expect(result.safeMessage).toContain('access_token=[redacted]')
    expect(result.safeMessage).toContain('authorization=[redacted]')
    expect(result.safeMessage).toContain('set-cookie=[redacted]')
    expect(result.safeMessage).toContain('x_api_key=[redacted]')
    expect(result.safeMessage).toContain('completionReservedUntil=[redacted]')

    for (const rawValue of rawValues) {
      expect(result.safeMessage).not.toContain(rawValue)
    }
  })

  test('redacts broader Unicode-split aliases in refreshHealthByAccountId safeMessage', async () => {
    const rawValues = Object.freeze([
      'raw-refresh-token-unicode-1',
      'raw-access-token-unicode-1',
      'raw-authorization-unicode-1',
      'raw-set-cookie-unicode-1',
      'raw-x-api-key-unicode-1',
      'raw-completion-reserved-until-unicode-1',
      'raw-completion-reserved-until-unicode-2',
      'raw-completion-reserved-until-unicode-3',
    ])
    const safeMessage = [
      `refresh​token=${rawValues[0]}`,
      `access​token=${rawValues[1]}`,
      `authoriza​tion=${rawValues[2]}`,
      `set​cookie=${rawValues[3]}`,
      `x​api​key=${rawValues[4]}`,
      `completion​reserved​until=${rawValues[5]}`,
      `completion​_reserved​_until=${rawValues[6]}`,
      `completion​-reserved​-until=${rawValues[7]}`,
    ].join(' ')

    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            id: '40000000-0000-0000-0000-000000000001',
          }),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'degraded' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            safeMessage,
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(result.safeMessage).toContain('refresh_token=[redacted]')
    expect(result.safeMessage).toContain('access_token=[redacted]')
    expect(result.safeMessage).toContain('authorization=[redacted]')
    expect(result.safeMessage).toContain('set-cookie=[redacted]')
    expect(result.safeMessage).toContain('x_api_key=[redacted]')
    expect(result.safeMessage).toContain('completionReservedUntil=[redacted]')

    for (const rawValue of rawValues) {
      expect(result.safeMessage).not.toContain(rawValue)
    }
  })

  test('manual refresh derives connector inputs from repository and returns safe account view', async () => {
    let refreshRequest: Parameters<SupplierConnector['refreshHealth']>[0] | null = null
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            status: input.status,
            healthState: input.healthState,
            lastHealthCheckAt: input.checkedAt,
            lastTokenRefreshAt: input.lastTokenRefreshAt,
            cooldownUntil: input.cooldownUntil,
          }),
      }),
      connector: createConnector({
        refreshHealth: async (request) => {
          refreshRequest = request
          return Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
            cooldownUntil: null,
          })
        },
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    expect(refreshRequest).toEqual({
      supplierAccountId: 'supplier-account-1',
      connectorAccountRef: 'cliproxy-internal-account-1',
      provider: 'openai',
    })
    expect(result.account).toMatchObject({ id: 'supplier-account-1', healthState: 'healthy', status: 'active' })
    expect(JSON.stringify(result.account)).not.toMatch(/connectorAccountRef|encryptedCredentialRef|cliproxy-internal-account-1|kms:\/\//)
  })

  test('manual refresh returns equal frozen account snapshots across repeated calls without leaking mutable internals', async () => {
    const mutableInternalLedger = { remaining: 42 }

    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            status: input.status,
            healthState: input.healthState,
            lastHealthCheckAt: input.checkedAt,
            lastTokenRefreshAt: input.lastTokenRefreshAt,
            cooldownUntil: input.cooldownUntil,
            internalLedger: mutableInternalLedger,
          } as SupplierAccountRecord),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
            cooldownUntil: null,
          }),
      }),
    })

    const first = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    const second = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    mutableInternalLedger.remaining = 0

    expect(first).toEqual(second)
    expect(first).not.toBe(second)
    expect(first.account).not.toBe(second.account)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.account)).toBe(true)
    expect(Object.isFrozen(second)).toBe(true)
    expect(Object.isFrozen(second.account)).toBe(true)

    const setLabelResult = Reflect.set(first.account, 'accountLabel', 'tampered-label')
    expect(setLabelResult).toBe(false)
    expect(first.account.accountLabel).toBe('Primary authorized account')
    expect(second.account.accountLabel).toBe('Primary authorized account')

    const serializedFirst = JSON.stringify(first.account)
    const serializedSecond = JSON.stringify(second.account)
    expect(serializedFirst).not.toContain('internalLedger')
    expect(serializedSecond).not.toContain('internalLedger')
  })

  test('manual refresh returns only safe account view fields against adversarial repository output', async () => {
    const rawConnectorAccountRef = 'sidecar://raw/account/ref-7'
    const rawEncryptedCredentialRef = "kms://raw/credential/ref-7-🔥-';DROP TABLE vault;"
    const rawConnectorSessionId = '40000000-0000-0000-0000-000000000777'
    const rawReservationToken = 'completionReservationToken=raw-reservation-token-7'
    const rawSidecarRef = 'rawSidecarRef=sidecar-internal-7'
    const rawCredentialRef = 'rawCredentialRef=credential-internal-7'
    const kmsBait = 'kms://bait/should-never-leak'

    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) =>
          Object.freeze({
            ...baseSupplierAccount,
            status: input.status,
            healthState: input.healthState,
            lastHealthCheckAt: input.checkedAt,
            lastTokenRefreshAt: input.lastTokenRefreshAt,
            cooldownUntil: input.cooldownUntil,
            connectorAccountRef: rawConnectorAccountRef,
            encryptedCredentialRef: rawEncryptedCredentialRef,
            connectorSessionId: rawConnectorSessionId,
            completionReservationToken: rawReservationToken,
            reservationLikeValue: rawReservationToken,
            rawSidecarRef,
            rawCredentialRef,
            kmsBait,
          } as SupplierAccountRecord),
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
            cooldownUntil: null,
          }),
      }),
    })

    const result = await service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    const serialized = JSON.stringify(result.account)

    expect(result.account).toMatchObject({ id: 'supplier-account-1', healthState: 'healthy', status: 'active' })
    expect(serialized).not.toMatch(
      /connectorAccountRef|encryptedCredentialRef|connectorSessionId|completionReservationToken|reservationLike|rawSidecarRef|rawCredentialRef|kms:\/\//,
    )
    expect(serialized).not.toContain(rawConnectorAccountRef)
    expect(serialized).not.toContain(rawEncryptedCredentialRef)
    expect(serialized).not.toContain(rawConnectorSessionId)
    expect(serialized).not.toContain(rawReservationToken)
    expect(serialized).not.toContain(rawSidecarRef)
    expect(serialized).not.toContain(rawCredentialRef)
    expect(serialized).not.toContain(kmsBait)
  })

  test('manual refresh does not call connector when account is missing and returns safe generic failure', async () => {
    let refreshHealthCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () => null,
      }),
      connector: createConnector({
        refreshHealth: async () => {
          refreshHealthCallCount += 1
          throw new Error('connector_should_not_be_called')
        },
      }),
    })

    const rejection = await service
      .refreshHealthByAccountId({ supplierAccountId: 'missing-account' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_account_not_found' })
    expect(refreshHealthCallCount).toBe(0)

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toMatch(/connectorAccountRef|encryptedCredentialRef|cliproxy|kms:\/\//)
  })

  test('manual refresh does not call connector for non-refreshable account and returns safe generic failure', async () => {
    let refreshHealthCallCount = 0
    const privateConnectorAccountRef = 'cliproxy-private-ref-disabled-1'
    const privateCredentialRef = "kms://private-credential-disabled-1-🔥-';DROP TABLE creds;"
    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            status: 'disabled',
            connectorAccountRef: privateConnectorAccountRef,
            encryptedCredentialRef: privateCredentialRef,
          }),
      }),
      connector: createConnector({
        refreshHealth: async () => {
          refreshHealthCallCount += 1
          throw new Error('connector_should_not_be_called')
        },
      }),
    })

    const rejection = await service
      .refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'invalid_supplier_status_transition' })
    expect(refreshHealthCallCount).toBe(0)

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toMatch(/connectorAccountRef|encryptedCredentialRef|cliproxy|kms:\/\//)
    expect(serialized).not.toContain(privateConnectorAccountRef)
    expect(serialized).not.toContain(privateCredentialRef)
  })

  test('manual refresh maps status-claim race to invalid_supplier_status_transition and never calls connector refresh', async () => {
    let refreshHealthCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        markSupplierHealthChecking: async () => {
          throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          refreshHealthCallCount += 1
          throw new Error('refreshHealth_should_not_be_called')
        },
      }),
    })

    await expect(service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'invalid_supplier_status_transition',
    )
    expect(refreshHealthCallCount).toBe(0)
  })

  test('manual refresh keeps connector sentinel errors on generic/sanitized failure path and persists failure cleanup', async () => {
    const updateSupplierHealthInputs: Array<Parameters<SupplierRepository['updateSupplierHealth']>[0]> = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updateSupplierHealthInputs.push(input)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
        },
      }),
    })

    const rejection = await service
      .refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(rejection).not.toMatchObject({ message: 'invalid_supplier_status_transition' })
    expect(updateSupplierHealthInputs).toEqual([
      {
        id: 'supplier-account-1',
        expectedStatus: 'health_checking',
        status: 'error',
        healthState: 'unhealthy',
        checkedAt: expect.any(String),
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      },
    ])
  })

  test('manual refresh does not treat connector-controlled invalid transition message as race sentinel', async () => {
    const updateSupplierHealthInputs: Array<Parameters<SupplierRepository['updateSupplierHealth']>[0]> = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updateSupplierHealthInputs.push(input)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          throw new Error('invalid_supplier_status_transition')
        },
      }),
    })

    const rejection = await service
      .refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
    expect(rejection).not.toMatchObject({ message: 'invalid_supplier_status_transition' })
    expect(updateSupplierHealthInputs).toEqual([
      {
        id: 'supplier-account-1',
        expectedStatus: 'health_checking',
        status: 'error',
        healthState: 'unhealthy',
        checkedAt: expect.any(String),
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      },
    ])
  })

  test('manual refresh maps final persistence race to invalid_supplier_status_transition and skips failure cleanup persistence', async () => {
    const updateSupplierHealthInputs: Array<Parameters<SupplierRepository['updateSupplierHealth']>[0]> = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updateSupplierHealthInputs.push(input)
          throw new Error(SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR)
        },
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:00:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
          }),
      }),
    })

    await expect(service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow(
      'invalid_supplier_status_transition',
    )
    expect(updateSupplierHealthInputs).toEqual([
      {
        id: 'supplier-account-1',
        expectedStatus: 'health_checking',
        status: 'active',
        healthState: 'healthy',
        checkedAt: '2026-04-25T00:00:00.000Z',
        lastTokenRefreshAt: null,
        cooldownUntil: null,
      },
    ])
  })

  test('manual refresh redacts connector errors and marks safe failure state', async () => {
    const updatedStatuses: string[] = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updatedStatuses.push(input.status)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          throw new Error('token=raw-secret connector_account_ref=raw-ref')
        },
      }),
    })

    await expect(service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).rejects.toThrow('supplier_connector_operation_failed')
    await expect(service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })).rejects.not.toThrow(/raw-secret|raw-ref|token|connector_account_ref/)
    expect(updatedStatuses).toEqual(['error', 'error'])
  })

  test('manual refresh preserves token/cooldown state on unavailable connector and redacts raw failure details', async () => {
    const previousLastTokenRefreshAt = '2026-04-25T00:02:00.000Z'
    const previousCooldownUntil = '2026-04-25T00:15:00.000Z'
    const updateInputs: Array<{
      id: string
      expectedStatus: string
      status: string
      healthState: string
      lastTokenRefreshAt: string | null
      cooldownUntil: string | null
    }> = []

    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () =>
          Object.freeze({
            ...baseSupplierAccount,
            status: 'active',
            lastTokenRefreshAt: previousLastTokenRefreshAt,
            cooldownUntil: previousCooldownUntil,
          }),
        updateSupplierHealth: async (input) => {
          updateInputs.push({
            id: input.id,
            expectedStatus: input.expectedStatus,
            status: input.status,
            healthState: input.healthState,
            lastTokenRefreshAt: input.lastTokenRefreshAt,
            cooldownUntil: input.cooldownUntil,
          })
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'unavailable' as const,
            reason: 'supplier_connector_not_configured',
          }),
      }),
    })

    const refresh = service.refreshHealthByAccountId({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })

    await expect(refresh).rejects.toThrow('supplier_connector_operation_failed')
    await expect(refresh).rejects.not.toThrow(/raw-secret|raw-ref|token|connectorAccountRef|sidecar unavailable|🔥/)
    expect(updateInputs).toEqual([
      {
        id: 'supplier-account-1',
        expectedStatus: 'health_checking',
        status: 'error',
        healthState: 'unhealthy',
        lastTokenRefreshAt: previousLastTokenRefreshAt,
        cooldownUntil: previousCooldownUntil,
      },
    ])
  })

  test('marks supplier account error when health connector is unavailable', async () => {
    const updatedStatuses: string[] = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updatedStatuses.push(input.status)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured' }),
      }),
    })

    await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })).rejects.toThrow('supplier_connector_operation_failed')
    expect(updatedStatuses).toEqual(['error'])
  })

  test('marks supplier account error when health connector throws', async () => {
    const updatedStatuses: string[] = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updatedStatuses.push(input.status)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          throw new Error('connector_network_error')
        },
      }),
    })

    await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(updatedStatuses).toEqual(['error'])
  })

  test.each(['throws', 'unavailable'] as const)(
    'user-scoped refreshHealth keeps failure generic/redacted and preserves safe health-update ordering when connector %s',
    async (failureMode) => {
      const privateConnectorAccountRef = 'sidecar://private/user-scope-health-ref-2'
      const privateEncryptedCredentialRef = "kms://private/user-scope-credential-ref-2-🔥-';DROP TABLE creds;"
      const previousLastTokenRefreshAt = '2026-04-25T00:02:00.000Z'
      const previousCooldownUntil = '2026-04-25T00:15:00.000Z'
      const lifecycleEvents: string[] = []
      type UpdateSupplierHealthInput = Parameters<SupplierRepository['updateSupplierHealth']>[0]
      const updateInputs: Array<
        Pick<UpdateSupplierHealthInput, 'id' | 'expectedStatus' | 'status' | 'healthState' | 'lastTokenRefreshAt' | 'cooldownUntil'>
      > = []

      const service = createSupplierService({
        repository: createRepository({
          findSupplierAccountById: async () =>
            Object.freeze({
              ...baseSupplierAccount,
              status: 'active',
              connectorAccountRef: privateConnectorAccountRef,
              encryptedCredentialRef: privateEncryptedCredentialRef,
              lastTokenRefreshAt: previousLastTokenRefreshAt,
              cooldownUntil: previousCooldownUntil,
            }),
          markSupplierHealthChecking: async (supplierAccountId, expectedStatus) => {
            lifecycleEvents.push(`mark:${supplierAccountId}:${expectedStatus}`)
            return Object.freeze({
              ...baseSupplierAccount,
              status: 'health_checking',
              connectorAccountRef: privateConnectorAccountRef,
              encryptedCredentialRef: privateEncryptedCredentialRef,
              lastTokenRefreshAt: previousLastTokenRefreshAt,
              cooldownUntil: previousCooldownUntil,
            })
          },
          updateSupplierHealth: async (input) => {
            lifecycleEvents.push(`update:${input.id}:${input.expectedStatus}:${input.status}`)
            updateInputs.push({
              id: input.id,
              expectedStatus: input.expectedStatus,
              status: input.status,
              healthState: input.healthState,
              lastTokenRefreshAt: input.lastTokenRefreshAt,
              cooldownUntil: input.cooldownUntil,
            })
            return baseSupplierAccount
          },
        }),
        connector: createConnector({
          refreshHealth: async () => {
            lifecycleEvents.push('connector:refreshHealth')

            if (failureMode === 'unavailable') {
              return Object.freeze({
                status: 'unavailable' as const,
                reason: 'supplier_connector_not_configured',
              })
            }

            throw new Error(
              `connector_refresh_failed connectorAccountRef=${privateConnectorAccountRef} encryptedCredentialRef=${privateEncryptedCredentialRef} rawCredential=fake-credential-sentinel-user-scope-2`,
            )
          },
        }),
      })

      const rejection = await service
        .refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })
        .then(() => null)
        .catch((error: unknown) => error)

      expect(rejection).not.toBeNull()
      expect(rejection).toMatchObject({ message: 'supplier_connector_operation_failed' })
      expect(lifecycleEvents).toEqual([
        'mark:supplier-account-1:active',
        'connector:refreshHealth',
        'update:supplier-account-1:health_checking:error',
      ])
      expect(updateInputs).toEqual([
        {
          id: 'supplier-account-1',
          expectedStatus: 'health_checking',
          status: 'error',
          healthState: 'unhealthy',
          lastTokenRefreshAt: previousLastTokenRefreshAt,
          cooldownUntil: previousCooldownUntil,
        },
      ])

      const serialized = serializeRejectionForRedactionAssertions(rejection)
      expect(serialized).not.toMatch(
        /connectorAccountRef|encryptedCredentialRef|sidecar:\/\/private\/user-scope-health-ref-2|kms:\/\/private\/user-scope-credential-ref-2|fake-credential-sentinel-user-scope-2|kms:\/\//,
      )
      expect(serialized).not.toContain(privateConnectorAccountRef)
      expect(serialized).not.toContain(privateEncryptedCredentialRef)
    },
  )

  test('marks supplier account error when health connector returns invalid payload', async () => {
    const updatedStatuses: string[] = []
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async (input) => {
          updatedStatuses.push(input.status)
          return baseSupplierAccount
        },
      }),
      connector: createConnector({
        refreshHealth: async () =>
          Object.freeze({
            status: 'checked' as const,
            healthState: 'healthy' as const,
            supportedModels: Object.freeze(['gpt-5.5']),
            checkedAt: '2026-04-25T00:01:00.000Z',
            lastTokenRefreshAt: null,
            cooldownUntil: null,
            amount: 10,
          }),
      }),
    })

    await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })).rejects.toThrow(
      'supplier_connector_operation_failed',
    )
    expect(updatedStatuses).toEqual(['error'])
  })

  test('preserves health refresh error when health cleanup fails', async () => {
    const service = createSupplierService({
      repository: createRepository({
        updateSupplierHealth: async () => {
          throw new Error('health_cleanup_failed')
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          throw new Error('connector_network_error')
        },
      }),
    })

    await expect(service.refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'supplier_connector_operation_failed' }), expect.objectContaining({ message: 'supplier_cleanup_operation_failed' })],
    })
  })

  test('rejects user-scoped health refresh for cross-tenant accounts without side effects or secret leakage', async () => {
    let connectorRefreshCallCount = 0
    let markHealthCheckingCallCount = 0
    let updateHealthCallCount = 0
    const crossTenantConnectorAccountRef = 'sidecar://cross-tenant/account/ref-1'
    const crossTenantEncryptedCredentialRef = "kms://cross-tenant/credential/ref-1-🔥-';DROP TABLE creds;"
    const crossTenantAccount = Object.freeze({
      ...baseSupplierAccount,
      supplierUserId: 'other-supplier-user-1',
      connectorAccountRef: crossTenantConnectorAccountRef,
      encryptedCredentialRef: crossTenantEncryptedCredentialRef,
    })

    const service = createSupplierService({
      repository: createRepository({
        findSupplierAccountById: async () => crossTenantAccount,
        markSupplierHealthChecking: async () => {
          markHealthCheckingCallCount += 1
          throw new Error('markSupplierHealthChecking_should_not_be_called')
        },
        updateSupplierHealth: async () => {
          updateHealthCallCount += 1
          throw new Error('updateSupplierHealth_should_not_be_called')
        },
      }),
      connector: createConnector({
        refreshHealth: async () => {
          connectorRefreshCallCount += 1
          throw new Error('refreshHealth_should_not_be_called')
        },
      }),
    })

    const rejection = await service
      .refreshHealth({ supplierUserId: 'supplier-user-1', supplierAccountId: 'supplier-account-1' })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(rejection).not.toBeNull()
    expect(rejection).toMatchObject({ message: 'supplier_account_not_found' })
    expect(connectorRefreshCallCount).toBe(0)
    expect(markHealthCheckingCallCount).toBe(0)
    expect(updateHealthCallCount).toBe(0)

    const serialized = serializeRejectionForRedactionAssertions(rejection)
    expect(serialized).not.toMatch(/connectorAccountRef|encryptedCredentialRef|sidecar:\/\/cross-tenant\/account\/ref-1|kms:\/\/cross-tenant\/credential\/ref-1|kms:\/\//)
    expect(serialized).not.toContain(crossTenantConnectorAccountRef)
    expect(serialized).not.toContain(crossTenantEncryptedCredentialRef)
  })

  test('listAccountViews uses supplier user id and returns safe immutable views for multiple accounts', async () => {
    let listSupplierAccountsByUserIdArgument: string | null = null
    const privateConnectorAccountRefA = 'sidecar://account/raw-ref-a'
    const privateConnectorAccountRefB = 'sidecar://account/raw-ref-b'
    const rawCredentialRefA = "kms://credential/raw-a-🔥-';DROP TABLE creds;"
    const rawCredentialRefB = 'kms://credential/raw-b'
    const rawConnectorSessionIdA = '40000000-0000-0000-0000-000000000091'
    const rawConnectorSessionIdB = '40000000-0000-0000-0000-000000000092'
    const rawReservationTokenA = 'reservation-token-raw-a'
    const rawReservationTokenB = 'reservation-token-raw-b'

    const accountA = Object.freeze({
      ...baseSupplierAccount,
      id: 'supplier-account-a',
      supplierUserId: 'supplier-user-list-1',
      accountLabel: 'Account A',
      connectorSessionId: rawConnectorSessionIdA,
      connectorAccountRef: privateConnectorAccountRefA,
      encryptedCredentialRef: rawCredentialRefA,
    })
    const accountB = Object.freeze({
      ...baseSupplierAccount,
      id: 'supplier-account-b',
      supplierUserId: 'supplier-user-list-1',
      accountLabel: 'Account B',
      connectorSessionId: rawConnectorSessionIdB,
      connectorAccountRef: privateConnectorAccountRefB,
      encryptedCredentialRef: rawCredentialRefB,
      status: 'active' as const,
      healthState: 'degraded' as const,
    })

    const service = createSupplierService({
      repository: createRepository({
        listSupplierAccountsByUserId: async (supplierUserId) => {
          listSupplierAccountsByUserIdArgument = supplierUserId
          return [accountA, accountB]
        },
      }),
      connector: createConnector(),
    })

    const views = await service.listAccountViews('supplier-user-list-1')
    const serializedViews = JSON.stringify(views)

    expect(listSupplierAccountsByUserIdArgument).toBe('supplier-user-list-1')
    expect(views).toMatchObject([
      { id: 'supplier-account-a', supplierUserId: 'supplier-user-list-1', accountLabel: 'Account A', status: 'connected', healthState: 'healthy' },
      { id: 'supplier-account-b', supplierUserId: 'supplier-user-list-1', accountLabel: 'Account B', status: 'active', healthState: 'degraded' },
    ])
    expect(views).toHaveLength(2)
    expect(Object.isFrozen(views)).toBe(true)
    expect(Object.isFrozen(views[0])).toBe(true)
    expect(Object.isFrozen(views[1])).toBe(true)

    const forbiddenTokens = [
      'connectorAccountRef',
      'encryptedCredentialRef',
      'connectorSessionId',
      'completionReservationToken',
      'rawSidecarAccountRef',
      'rawCredentialRef',
      'reservationToken',
      privateConnectorAccountRefA,
      privateConnectorAccountRefB,
      rawCredentialRefA,
      rawCredentialRefB,
      rawConnectorSessionIdA,
      rawConnectorSessionIdB,
      rawReservationTokenA,
      rawReservationTokenB,
      'kms://',
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(serializedViews).not.toContain(forbiddenToken)
    }
  })

  test('listAccountViews returns fresh frozen snapshots without leaking provider credential internals', async () => {
    type SupplierAccountRecordWithProviderInternals = SupplierAccountRecord & {
      providerCredentialRaw: string
      providerAccessToken: string
      providerRefreshToken: string
      internalQuotaLedger: Readonly<{ remaining: number }>
    }

    const firstInternalQuotaLedger = Object.freeze({ remaining: 7 })
    const firstSourceAccount = Object.freeze({
      ...baseSupplierAccount,
      id: 'supplier-account-mutable-1',
      supplierUserId: 'supplier-user-mutable-1',
      accountLabel: 'Mutable Source Account',
      providerCredentialRaw: "fake-provider-credential-sentinel-🔥-';DROP TABLE providers;",
      providerAccessToken: 'raw-provider-access-token',
      providerRefreshToken: 'raw-provider-refresh-token',
      internalQuotaLedger: firstInternalQuotaLedger,
    } satisfies SupplierAccountRecordWithProviderInternals)

    const secondInternalQuotaLedger = Object.freeze({ ...firstInternalQuotaLedger, remaining: 0 })
    const secondSourceAccount = Object.freeze({
      ...firstSourceAccount,
      accountLabel: 'Mutated after first projection',
      internalQuotaLedger: secondInternalQuotaLedger,
    } satisfies SupplierAccountRecordWithProviderInternals)

    let listCallCount = 0
    const service = createSupplierService({
      repository: createRepository({
        listSupplierAccountsByUserId: async () => {
          listCallCount += 1
          return [listCallCount === 1 ? firstSourceAccount : secondSourceAccount]
        },
      }),
      connector: createConnector(),
    })

    const firstViews = await service.listAccountViews('supplier-user-mutable-1')
    const secondViews = await service.listAccountViews('supplier-user-mutable-1')

    const firstSerialized = JSON.stringify(firstViews)
    const secondSerialized = JSON.stringify(secondViews)

    expect(firstViews).toHaveLength(1)
    expect(secondViews).toHaveLength(1)
    expect(firstViews[0].accountLabel).toBe('Mutable Source Account')
    expect(secondViews[0].accountLabel).toBe('Mutated after first projection')
    expect(firstViews[0]).not.toBe(secondViews[0])
    expect(firstViews).not.toBe(secondViews)
    expect(Object.isFrozen(firstViews)).toBe(true)
    expect(Object.isFrozen(firstViews[0])).toBe(true)
    expect(Object.isFrozen(secondViews)).toBe(true)
    expect(Object.isFrozen(secondViews[0])).toBe(true)

    const forbiddenTokens = [
      'providerCredentialRaw',
      'providerAccessToken',
      'providerRefreshToken',
      'internalQuotaLedger',
      'fake-provider-credential-sentinel',
      'raw-provider-access-token',
      'raw-provider-refresh-token',
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(firstSerialized).not.toContain(forbiddenToken)
      expect(secondSerialized).not.toContain(forbiddenToken)
    }
  })

  test('listAccountViews returns fresh frozen snapshots and mutation attempts cannot bleed into later calls', async () => {
    const service = createSupplierService({
      repository: createRepository({
        listSupplierAccountsByUserId: async () => [baseSupplierAccount],
      }),
      connector: createConnector(),
    })

    const firstViews = await service.listAccountViews('supplier-user-1')

    expect(firstViews).toHaveLength(1)
    expect(Object.isFrozen(firstViews)).toBe(true)
    expect(Object.isFrozen(firstViews[0])).toBe(true)

    const firstView = firstViews[0]
    const setLabelResult = Reflect.set(firstView, 'accountLabel', 'tampered-label')

    expect(setLabelResult).toBe(false)
    expect(firstViews[0].accountLabel).toBe('Primary authorized account')

    const secondViews = await service.listAccountViews('supplier-user-1')

    expect(secondViews).toHaveLength(1)
    expect(secondViews).not.toBe(firstViews)
    expect(secondViews[0]).not.toBe(firstViews[0])
    expect(Object.isFrozen(secondViews)).toBe(true)
    expect(Object.isFrozen(secondViews[0])).toBe(true)
    expect(secondViews[0].accountLabel).toBe('Primary authorized account')
  })

  test('returns supplier account views without internal connector or credential references', () => {
    const view = toSupplierAccountView(baseSupplierAccount)
    const serialized = JSON.stringify(view)

    expect(view).toMatchObject({
      id: 'supplier-account-1',
      provider: 'openai',
      planTier: null,
      accountLabel: 'Primary authorized account',
      connectorType: 'cliproxy_sidecar',
      status: 'connected',
      healthState: 'healthy',
    })
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('cliproxy-internal-account-1')
    expect(serialized).not.toContain('kms://supplier-account-1')
  })

  test('toSupplierAccountView returns a frozen safe snapshot without token-like or request-internal fields', () => {
    const privateConnectorAccountRef = 'sidecar://private/view/account-ref-1'
    const privateEncryptedCredentialRef = "kms://private/view/credential-ref-1-🔥-';DROP TABLE creds;"
    const privateRawConnectorRef = 'rawConnectorRef=view-raw-connector-ref-1'
    const privateRawCredentialRef = 'rawCredentialRef=view-raw-credential-ref-1'
    const privateAccessToken = 'view-access-token-1'
    const privateRefreshToken = 'view-refresh-token-1'
    const privateAuthorizationHeader = 'Bearer view-private-auth-header-1'

    const adversarialRecord = Object.freeze({
      ...baseSupplierAccount,
      connectorAccountRef: privateConnectorAccountRef,
      encryptedCredentialRef: privateEncryptedCredentialRef,
      rawConnectorRef: privateRawConnectorRef,
      rawCredentialRef: privateRawCredentialRef,
      accessToken: privateAccessToken,
      refreshToken: privateRefreshToken,
      requestHeaders: Object.freeze({ authorization: privateAuthorizationHeader }),
      requestBody: Object.freeze({ connectorAccountRef: privateConnectorAccountRef }),
    } as SupplierAccountRecord)

    const view = toSupplierAccountView(adversarialRecord)
    const serialized = JSON.stringify(view)

    expect(Object.isFrozen(view)).toBe(true)

    const forbiddenTokens = [
      'connectorAccountRef',
      'encryptedCredentialRef',
      'rawConnectorRef',
      'rawCredentialRef',
      'accessToken',
      'refreshToken',
      'authorization',
      'requestHeaders',
      'requestBody',
      privateConnectorAccountRef,
      privateEncryptedCredentialRef,
      privateRawConnectorRef,
      privateRawCredentialRef,
      privateAccessToken,
      privateRefreshToken,
      privateAuthorizationHeader,
      'kms://',
    ]

    for (const forbiddenToken of forbiddenTokens) {
      expect(serialized).not.toContain(forbiddenToken)
    }
  })
})
