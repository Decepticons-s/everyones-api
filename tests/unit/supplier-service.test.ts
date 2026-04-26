import { describe, expect, test } from 'vitest'

import { ConnectorCompletionUnknownError } from '@/modules/connector/supplier-connector'
import type { SupplierConnector } from '@/modules/connector/supplier-connector'
import type { SupplierRepository } from '@/modules/suppliers/supplier-repository'
import {
  assertSupplierStatusTransition,
  createSupplierService,
  toSupplierAccountView,
  type SupplierAccountRecord,
} from '@/modules/suppliers/supplier-service'

const baseSupplierAccount: SupplierAccountRecord = Object.freeze({
  id: 'supplier-account-1',
  connectorSessionId: 'connector-session-1',
  supplierUserId: 'supplier-user-1',
  provider: 'openai',
  accountLabel: 'Primary authorized account',
  connectorType: 'cliproxy_sidecar',
  connectorAccountRef: 'cliproxy-internal-account-1',
  encryptedCredentialRef: 'kms://supplier-account-1',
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
        id: 'connector-session-1',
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
        id: 'connector-session-1',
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
        id: 'connector-session-1',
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
    failConnectorSession: async () => undefined,
    finalizeConnection: async () => baseSupplierAccount,
    findSupplierAccountById: async () => baseSupplierAccount,
    listSupplierAccountsByUserId: async () => [baseSupplierAccount],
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

describe('supplier service', () => {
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
        startConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured token=raw-secret' as never }),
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
      authorizationUrlPolicy: Object.freeze({ allowedHttpsHosts: Object.freeze(['connect.example.com']), allowLocalHttp: false }),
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
      authorizationUrlPolicy: Object.freeze({ allowedHttpsHosts: Object.freeze(['connect.example.com']), allowLocalHttp: false }),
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
      authorizationUrlPolicy: Object.freeze({ allowedHttpsHosts: Object.freeze(['connect.example.com']), allowLocalHttp: false }),
    })

    await expect(service.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })).resolves.toMatchObject({
      authorizationUrl: 'https://connect.example.com/oauth',
    })
  })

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
        completeConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured token=raw-secret' as never }),
      }),
    })

    await expect(
      service.completeConnection({ supplierUserId: 'supplier-user-1', provider: 'openai', connectorSessionRef: 'connector-session-ref-1' }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    expect(failedSessionId).toBe('connector-session-1')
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
    expect(unknownSessionId).toBe('connector-session-1')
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
    expect(unknownSessionId).toBe('connector-session-1')
    expect(failedSessionId).toBeNull()
  })

  test('reconciles a completion_unknown session through idempotent completion', async () => {
    let reservedUnknown = false
    const service = createSupplierService({
      repository: createRepository({
        reserveUnknownConnectorSession: async () => {
          reservedUnknown = true
          return Object.freeze({
            id: 'connector-session-1',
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
    expect(unknownSessionId).toBe('connector-session-1')
    expect(failedSessionId).toBeNull()
  })

  test('preserves connector completion error when session cleanup fails', async () => {
    const service = createSupplierService({
      repository: createRepository({
        failConnectorSession: async () => {
          throw new Error('cleanup_failed')
        },
      }),
      connector: createConnector({
        completeConnection: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured token=raw-secret' as never }),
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
        refreshHealth: async () => Object.freeze({ status: 'unavailable' as const, reason: 'supplier_connector_not_configured token=raw-secret' as never }),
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

  test('rejects health refresh for accounts owned by another supplier', async () => {
    const service = createSupplierService({
      repository: createRepository(),
      connector: createConnector(),
    })

    await expect(service.refreshHealth({ supplierUserId: 'supplier-user-2', supplierAccountId: 'supplier-account-1' })).rejects.toThrow(
      'supplier_account_not_found',
    )
  })

  test('returns supplier account views without internal connector or credential references', () => {
    const view = toSupplierAccountView(baseSupplierAccount)
    const serialized = JSON.stringify(view)

    expect(view).toMatchObject({
      id: 'supplier-account-1',
      provider: 'openai',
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
})
