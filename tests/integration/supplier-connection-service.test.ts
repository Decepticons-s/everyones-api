import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test } from 'vitest'

import { createCLIProxySidecarConnector } from '@/modules/connector/cliproxy-sidecar-connector'
import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'
import { ConnectorCompletionUnknownError } from '@/modules/connector/supplier-connector'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierService } from '@/modules/suppliers/supplier-service'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

const mockAuthorizationUrlPolicy = Object.freeze({
  allowedEntries: Object.freeze([
    Object.freeze({ protocol: 'http:' as const, hostname: 'localhost', port: '3010', pathPrefix: '/mock/cliproxy/connect' }),
  ]),
})

async function createSupplierUser(database: PGlite): Promise<void> {
  await database.query(
    `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000301', 'supplier-service@example.com', 'Supplier Service', 'active')
`,
  )
  await database.query(
    `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000301', '00000000-0000-0000-0000-000000000002')
`,
  )
}

describe('supplier connection service', () => {
  test('records a pending connector session with CLIProxy sidecar connector type', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
      }),
      fetch: async () =>
        new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const sessions = await database.query<{ connector_type: string; status: string }>(
      'SELECT connector_type, status FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )

    expect(started).toMatchObject({ status: 'started', connectorType: 'cliproxy_sidecar', provider: 'openai' })
    expect(sessions.rows[0]).toEqual({ connector_type: 'cliproxy_sidecar', status: 'pending' })
  })

  test('finalizes a DB account through CLIProxy sidecar completion without exposing connector refs', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
      }),
      fetch: async (input) => {
        const url = String(input)

        if (url.endsWith('/supplier-connections/complete')) {
          return new Response(
            JSON.stringify({
              connectorAccountRef: 'sidecar-account-1',
              encryptedCredentialRef: 'kms://credential-ref-1',
              accountLabel: 'Production OpenAI',
              connectedAt: '2026-04-25T00:00:00.000Z',
              planTier: 'ProLite',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }

        return new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-complete-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })
    const sessions = await database.query<{ status: string }>(
      'SELECT status FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )
    const accounts = await database.query<{
      auth_id: string
      connector_account_ref: string
      encrypted_credential_ref: string | null
      plan_tier: string | null
      route_weight: number
    }>(
      'SELECT auth_id, connector_account_ref, encrypted_credential_ref, plan_tier, route_weight FROM supplier_accounts WHERE id = $1',
      [completed.account.id],
    )

    expect(completed.account).toMatchObject({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      accountLabel: 'Production OpenAI',
      connectorType: 'cliproxy_sidecar',
      planTier: 'pro',
      status: 'connected',
      healthState: 'unknown',
    })
    expect(JSON.stringify(completed.account)).not.toMatch(/encryptedCredentialRef|connectorAccountRef|kms:\/\//i)
    expect(sessions.rows[0]).toEqual({ status: 'completed' })
    expect(accounts.rows[0]).toEqual({
      auth_id: 'sidecar-account-1',
      connector_account_ref: 'sidecar-account-1',
      encrypted_credential_ref: 'kms://credential-ref-1',
      plan_tier: 'pro',
      route_weight: 100,
    })
  })

  test('keeps explicit not-completed business failures retryable until later completion', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    let completionCallCount = 0
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
        bearerToken: 'sidecar-secret-token',
      }),
      fetch: async (input) => {
        const url = String(input)

        if (url.endsWith('/supplier-connections/complete')) {
          completionCallCount += 1

          if (completionCallCount === 1) {
            return new Response(JSON.stringify({ status: 'failed', reason: 'completion_not_completed' }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            })
          }

          return new Response(
            JSON.stringify({
              connectorAccountRef: 'sidecar-account-retry-1',
              encryptedCredentialRef: 'kms://credential-retry-1',
              accountLabel: 'Retried OpenAI',
              connectedAt: '2026-04-25T00:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }

        return new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-retry-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })

    const incompleteCompletion = service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    await expect(incompleteCompletion).rejects.toThrow('supplier_connector_operation_failed')
    await expect(incompleteCompletion).rejects.not.toThrow(/sidecar-secret-token|raw-sidecar-body|completion_not_completed|cliproxy_sidecar_complete_failed/)

    const retryableSessions = await database.query<{ status: string; completion_reservation_token: string | null }>(
      'SELECT status, completion_reservation_token::text AS completion_reservation_token FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )

    expect(retryableSessions.rows[0]).toEqual({ status: 'pending', completion_reservation_token: null })

    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })
    const completedSessions = await database.query<{ status: string }>(
      'SELECT status FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )

    expect(completed.account).toMatchObject({ accountLabel: 'Retried OpenAI', status: 'connected' })
    expect(JSON.stringify(completed.account)).not.toMatch(/sidecar-account-retry-1|kms:\/\/credential-retry-1|connectorAccountRef|encryptedCredentialRef/)
    expect(completedSessions.rows[0]).toEqual({ status: 'completed' })
    expect(completionCallCount).toBe(2)
  })

  test('treats raw non-2xx completion responses as completion_unknown after request is sent', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
        bearerToken: 'sidecar-secret-token',
      }),
      fetch: async (input) => {
        const url = String(input)

        if (url.endsWith('/supplier-connections/complete')) {
          return new Response('sidecar-secret-token raw-sidecar-body', { status: 500 })
        }

        return new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-raw-non-2xx-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completion = service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    await expect(completion).rejects.toThrow('supplier_connector_operation_failed')
    await expect(completion).rejects.not.toThrow(/sidecar-secret-token|raw-sidecar-body/)

    const sessions = await database.query<{ status: string }>('SELECT status FROM supplier_connector_sessions WHERE connector_session_ref = $1', [started.connectorSessionRef])

    expect(sessions.rows[0]).toEqual({ status: 'completion_unknown' })
  })

  test('marks ambiguous CLIProxy completion as completion_unknown instead of failed', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
      }),
      fetch: async (input, init) => {
        const url = String(input)

        if (url.endsWith('/supplier-connections/complete')) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
          })
        }

        return new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-unknown-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completion = service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    await expect(completion).rejects.toThrow('supplier_connector_operation_failed')

    const sessions = await database.query<{ status: string; completion_reservation_token: string | null }>(
      'SELECT status, completion_reservation_token::text AS completion_reservation_token FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )

    expect(sessions.rows[0]).toEqual({ status: 'completion_unknown', completion_reservation_token: null })
  })

  test('treats invalid completion response JSON as completion_unknown after request is sent', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = createCLIProxySidecarConnector({
      config: Object.freeze({
        baseUrl: 'http://127.0.0.1:4010',
        timeoutMs: 50,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' }),
        ]),
      }),
      fetch: async (input) => {
        const url = String(input)

        if (url.endsWith('/supplier-connections/complete')) {
          return new Response('{', { status: 200, headers: { 'content-type': 'application/json' } })
        }

        return new Response(
          JSON.stringify({
            authorizationUrl: 'https://connect.example.com/oauth/start?state=abc',
            connectorSessionRef: 'sidecar-session-invalid-json-1',
            expiresAt: '2099-01-01T00:15:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: Object.freeze({
        allowedEntries: Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
      }),
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    await expect(
      service.completeConnection({
        supplierUserId: '10000000-0000-0000-0000-000000000301',
        provider: 'openai',
        connectorSessionRef: started.connectorSessionRef,
      }),
    ).rejects.toThrow('supplier_connector_operation_failed')

    const sessions = await database.query<{ status: string }>('SELECT status FROM supplier_connector_sessions WHERE connector_session_ref = $1', [started.connectorSessionRef])

    expect(sessions.rows[0]).toEqual({ status: 'completion_unknown' })
  })

  test('records a pending connector session and connected supplier account through mocked sidecar flow', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    expect(started).toMatchObject({ status: 'started', connectorType: 'mock', provider: 'openai' })

    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    expect(completed.account).toMatchObject({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      status: 'connected',
      healthState: 'unknown',
    })
    expect(JSON.stringify(completed.account)).not.toMatch(/encryptedCredentialRef|connectorAccountRef|kms:\/\//i)

    const accounts = await service.listAccountViews('10000000-0000-0000-0000-000000000301')
    expect(accounts).toHaveLength(1)
    expect(JSON.stringify(accounts[0])).not.toMatch(/encryptedCredentialRef|connectorAccountRef|kms:\/\//i)
  })

  test('rejects connection start for disabled supplier users', async () => {
    const database = await createMigratedDatabase()
    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000304', 'disabled-supplier@example.com', 'Disabled Supplier', 'disabled')
`,
    )
    await database.query(
      `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000304', '00000000-0000-0000-0000-000000000002')
`,
    )
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    await expect(service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000304', provider: 'openai' })).rejects.toThrow(
      'supplier_user_not_authorized',
    )
  })

  test('rejects connection completion without an owned pending connector session', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000302', 'other-supplier@example.com', 'Other Supplier', 'active')
`,
    )
    await database.query(
      `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000302', '00000000-0000-0000-0000-000000000002')
`,
    )
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })

    await expect(
      service.completeConnection({
        supplierUserId: '10000000-0000-0000-0000-000000000302',
        provider: 'openai',
        connectorSessionRef: started.connectorSessionRef,
      }),
    ).rejects.toThrow('supplier_connector_session_not_found')

    const accounts = await service.listAccountViews('10000000-0000-0000-0000-000000000302')
    expect(accounts).toEqual([])
  })

  test('does not call connector completion when the session is not owned by the supplier', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    await database.query(
      `
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000303', 'third-supplier@example.com', 'Third Supplier', 'active')
`,
    )
    await database.query(
      `
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000303', '00000000-0000-0000-0000-000000000002')
`,
    )
    const connector = createMockSupplierConnector()
    let completeConnectionCallCount = 0
    const countingConnector = Object.freeze({
      ...connector,
      completeConnection: async (...args: Parameters<typeof connector.completeConnection>) => {
        completeConnectionCallCount += 1
        return connector.completeConnection(...args)
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: countingConnector,
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })

    await expect(
      service.completeConnection({
        supplierUserId: '10000000-0000-0000-0000-000000000303',
        provider: 'openai',
        connectorSessionRef: started.connectorSessionRef,
      }),
    ).rejects.toThrow('supplier_connector_session_not_found')
    expect(completeConnectionCallCount).toBe(0)
  })

  test('does not fail an expired completion reservation', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await database.query(
      `
UPDATE supplier_connector_sessions
SET completion_reserved_until = NOW() - INTERVAL '1 second'
WHERE id = $1
`,
      [reservation.id],
    )

    const reservationToken = reservation.completionReservationToken
    expect(reservationToken).toBeTruthy()
    await expect(repository.failConnectorSession(reservation.id, reservationToken ?? '')).rejects.toThrow('supplier_connector_session_not_found')
    const sessions = await database.query<{ status: string }>('SELECT status FROM supplier_connector_sessions WHERE id = $1', [reservation.id])

    expect(sessions.rows[0]?.status).toBe('completing')
  })

  test('reconcile reserve rejects expired completion_unknown sessions', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')
    await database.query(
      `
UPDATE supplier_connector_sessions
SET expires_at = NOW() - INTERVAL '1 second'
WHERE id = $1
`,
      [reservation.id],
    )

    await expect(repository.reserveUnknownConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
  })

  test('ordinary reserve rejects completion_unknown sessions', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')

    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')

    await expect(repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
  })

  test('does not mark completion_unknown for a newer completion reservation after a stale ambiguity', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const staleReservation = await repository.reserveConnectorSession(
      started.connectorSessionRef,
      '10000000-0000-0000-0000-000000000301',
      'openai',
    )
    await database.query(
      `
UPDATE supplier_connector_sessions
SET completion_reserved_until = NOW() - INTERVAL '1 second'
WHERE id = $1
`,
      [staleReservation.id],
    )
    const currentReservation = await repository.reserveConnectorSession(
      started.connectorSessionRef,
      '10000000-0000-0000-0000-000000000301',
      'openai',
    )

    await expect(repository.markConnectorSessionCompletionUnknown(staleReservation.id, staleReservation.completionReservationToken ?? '')).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
    const sessions = await database.query<{ status: string; completion_reservation_token: string }>(
      `
SELECT status, completion_reservation_token::text AS completion_reservation_token
FROM supplier_connector_sessions
WHERE id = $1
`,
      [currentReservation.id],
    )

    expect(sessions.rows[0]).toEqual({
      status: 'completing',
      completion_reservation_token: currentReservation.completionReservationToken,
    })
  })

  test('reconciles a completion_unknown session to completed through idempotent sidecar completion', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async () =>
        Object.freeze({
          status: 'connected' as const,
          provider: 'openai' as const,
          connectorType: 'cliproxy_sidecar' as const,
          connectorAccountRef: 'sidecar-account-reconciled-1',
          encryptedCredentialRef: 'kms://credential-reconciled-1',
          accountLabel: 'Reconciled OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
    })
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({ repository, connector, authorizationUrlPolicy: mockAuthorizationUrlPolicy })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')

    const reconciled = await service.reconcileConnectionCompletion({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })
    const sessions = await database.query<{ status: string }>('SELECT status FROM supplier_connector_sessions WHERE connector_session_ref = $1', [started.connectorSessionRef])

    expect(reconciled.account).toMatchObject({ accountLabel: 'Reconciled OpenAI', status: 'connected' })
    expect(JSON.stringify(reconciled.account)).not.toMatch(/sidecar-account-reconciled-1|kms:\/\/credential-reconciled-1|connectorAccountRef|encryptedCredentialRef/)
    expect(sessions.rows[0]).toEqual({ status: 'completed' })
  })

  test('manually reconciles a completion_unknown session by internal session id', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    let completeConnectionCallCount = 0
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async () => {
        completeConnectionCallCount += 1
        return Object.freeze({
          status: 'connected' as const,
          provider: 'openai' as const,
          connectorType: 'cliproxy_sidecar' as const,
          connectorAccountRef: 'sidecar-account-manual-reconciled-1',
          encryptedCredentialRef: 'kms://credential-manual-reconciled-1',
          accountLabel: 'Manual Reconciled OpenAI',
          connectedAt: '2026-04-25T00:00:00.000Z',
        })
      },
    })
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({ repository, connector, authorizationUrlPolicy: mockAuthorizationUrlPolicy })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')

    const reconciled = await service.reconcileConnectionCompletionBySessionId({ connectorSessionId: reservation.id })
    const sessions = await database.query<{ status: string; completion_reservation_token: string | null }>(
      'SELECT status, completion_reservation_token::text AS completion_reservation_token FROM supplier_connector_sessions WHERE id = $1',
      [reservation.id],
    )

    expect(completeConnectionCallCount).toBe(1)
    expect(reconciled.account).toMatchObject({ accountLabel: 'Manual Reconciled OpenAI', status: 'connected' })
    expect(JSON.stringify(reconciled.account)).not.toMatch(
      /sidecar-account-manual-reconciled-1|kms:\/\/credential-manual-reconciled-1|connectorAccountRef|encryptedCredentialRef|connectorSessionRef|completionReservationToken|sidecar-session/,
    )
    expect(sessions.rows[0]).toEqual({ status: 'completed', completion_reservation_token: null })
  })

  test('does not call connector when session-id reconcile targets a non-unknown session', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    let completeConnectionCallCount = 0
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async () => {
        completeConnectionCallCount += 1
        throw new Error('connector_should_not_be_called')
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const sessions = await database.query<{ id: string }>('SELECT id FROM supplier_connector_sessions WHERE connector_session_ref = $1', [started.connectorSessionRef])

    await expect(service.reconcileConnectionCompletionBySessionId({ connectorSessionId: sessions.rows[0]?.id ?? '' })).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
    expect(completeConnectionCallCount).toBe(0)
  })

  test('keeps completion_unknown when session-id reconcile encounters another ambiguous completion', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    let completeConnectionCallCount = 0
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async () => {
        completeConnectionCallCount += 1
        throw new ConnectorCompletionUnknownError()
      },
    })
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({ repository, connector, authorizationUrlPolicy: mockAuthorizationUrlPolicy })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')

    const reconciliation = service.reconcileConnectionCompletionBySessionId({ connectorSessionId: reservation.id })

    await expect(reconciliation).rejects.toThrow('supplier_connector_operation_failed')
    await expect(reconciliation).rejects.not.toThrow(/sidecar|token|connectorSessionRef|completionReservationToken|raw-sidecar-body/)
    const sessions = await database.query<{ status: string; completion_reservation_token: string | null }>(
      'SELECT status, completion_reservation_token::text AS completion_reservation_token FROM supplier_connector_sessions WHERE id = $1',
      [reservation.id],
    )

    expect(completeConnectionCallCount).toBe(1)
    expect(sessions.rows[0]).toEqual({ status: 'completion_unknown', completion_reservation_token: null })
  })

  test('keeps completion_unknown when reconcile encounters another ambiguous completion', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async () => {
        throw new ConnectorCompletionUnknownError()
      },
    })
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({ repository, connector, authorizationUrlPolicy: mockAuthorizationUrlPolicy })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')
    await repository.markConnectorSessionCompletionUnknown(reservation.id, reservation.completionReservationToken ?? '')

    await expect(
      service.reconcileConnectionCompletion({
        supplierUserId: '10000000-0000-0000-0000-000000000301',
        provider: 'openai',
        connectorSessionRef: started.connectorSessionRef,
      }),
    ).rejects.toThrow('supplier_connector_operation_failed')
    const sessions = await database.query<{ status: string; completion_reservation_token: string | null }>(
      'SELECT status, completion_reservation_token::text AS completion_reservation_token FROM supplier_connector_sessions WHERE connector_session_ref = $1',
      [started.connectorSessionRef],
    )

    expect(sessions.rows[0]).toEqual({ status: 'completion_unknown', completion_reservation_token: null })
  })

  test('does not fail a newer completion reservation after stale connector failure', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const staleReservation = await repository.reserveConnectorSession(
      started.connectorSessionRef,
      '10000000-0000-0000-0000-000000000301',
      'openai',
    )
    await database.query(
      `
UPDATE supplier_connector_sessions
SET completion_reserved_until = NOW() - INTERVAL '1 second'
WHERE id = $1
`,
      [staleReservation.id],
    )
    const currentReservation = await repository.reserveConnectorSession(
      started.connectorSessionRef,
      '10000000-0000-0000-0000-000000000301',
      'openai',
    )

    const staleReservationToken = staleReservation.completionReservationToken
    expect(staleReservationToken).toBeTruthy()
    await expect(repository.failConnectorSession(staleReservation.id, staleReservationToken ?? '')).rejects.toThrow(
      'supplier_connector_session_not_found',
    )
    const sessions = await database.query<{ status: string; completion_reservation_token: string }>(
      `
SELECT status, completion_reservation_token::text AS completion_reservation_token
FROM supplier_connector_sessions
WHERE id = $1
`,
      [currentReservation.id],
    )

    expect(sessions.rows[0]).toEqual({
      status: 'completing',
      completion_reservation_token: currentReservation.completionReservationToken,
    })
  })

  test('fails a matching completion reservation without throwing', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const service = createSupplierService({
      repository,
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const reservation = await repository.reserveConnectorSession(started.connectorSessionRef, '10000000-0000-0000-0000-000000000301', 'openai')

    const reservationToken = reservation.completionReservationToken
    expect(reservationToken).toBeTruthy()
    await expect(repository.failConnectorSession(reservation.id, reservationToken ?? '')).resolves.toBeUndefined()
    const sessions = await database.query<{
      status: string
      completion_reservation_token: string | null
      completion_reserved_until: Date | null
    }>(
      `
SELECT status, completion_reservation_token::text AS completion_reservation_token, completion_reserved_until
FROM supplier_connector_sessions
WHERE id = $1
`,
      [reservation.id],
    )

    expect(sessions.rows[0]).toEqual({
      status: 'failed',
      completion_reservation_token: null,
      completion_reserved_until: null,
    })
  })

  test('refreshes supplier account health and capabilities without exposing connector credentials', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    const health = await service.refreshHealth({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      supplierAccountId: completed.account.id,
    })
    const accountViews = await service.listAccountViews('10000000-0000-0000-0000-000000000301')

    expect(health).toMatchObject({ healthState: 'healthy', supportedModels: ['gpt-5.5'] })
    expect(accountViews[0]).toMatchObject({ status: 'active', healthState: 'healthy' })
    expect(JSON.stringify(health)).not.toMatch(/accessToken|refreshToken|authorization|cookie|apiKey/i)
  })

  test('does not overwrite account status changed during health refresh', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const connector = createMockSupplierConnector()
    const racingConnector = Object.freeze({
      ...connector,
      refreshHealth: async (...args: Parameters<typeof connector.refreshHealth>) => {
        await database.query(
          `
UPDATE supplier_accounts
SET status = 'disabled', updated_at = NOW()
WHERE supplier_user_id = '10000000-0000-0000-0000-000000000301'
`,
        )
        return connector.refreshHealth(...args)
      },
    })
    const service = createSupplierService({
      repository,
      connector: racingConnector,
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    let refreshError: unknown
    try {
      await service.refreshHealth({ supplierUserId: '10000000-0000-0000-0000-000000000301', supplierAccountId: completed.account.id })
    } catch (error) {
      refreshError = error
    }

    expect(refreshError).toBeInstanceOf(Error)
    const refreshErrorMessage = (refreshError as Error).message
    expect(refreshErrorMessage).toBe('invalid_supplier_status_transition')
    expect(refreshErrorMessage).not.toMatch(/connectorAccountRef|encryptedCredentialRef|kms:\/\//i)
    expect(refreshError as { connectorAccountRef?: unknown; encryptedCredentialRef?: unknown }).toEqual(
      expect.not.objectContaining({
        connectorAccountRef: expect.anything(),
        encryptedCredentialRef: expect.anything(),
      }),
    )

    const accountViews = await service.listAccountViews('10000000-0000-0000-0000-000000000301')

    expect(accountViews[0]).toMatchObject({ status: 'disabled' })
  })

  test('manually refreshes supplier health by internal account id', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: createMockSupplierConnector(),
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    const refreshed = await service.refreshHealthByAccountId({ supplierAccountId: completed.account.id })

    expect(refreshed.account).toMatchObject({ id: completed.account.id, status: 'active', healthState: 'healthy' })
    expect(JSON.stringify(refreshed.account)).not.toMatch(/connectorAccountRef|encryptedCredentialRef|kms:\/\//i)
  })

  test('manual refresh does not call connector when account id does not exist', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    let refreshHealthCallCount = 0
    const connector = createMockSupplierConnector()
    const countingConnector = Object.freeze({
      ...connector,
      refreshHealth: async (...args: Parameters<typeof connector.refreshHealth>) => {
        refreshHealthCallCount += 1
        return connector.refreshHealth(...args)
      },
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector: countingConnector,
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    await expect(service.refreshHealthByAccountId({ supplierAccountId: '50000000-0000-0000-0000-000000000999' })).rejects.toThrow('supplier_account_not_found')
    expect(refreshHealthCallCount).toBe(0)
  })

  test('manual refresh keeps status guard and redacts connector failure', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const connector = createMockSupplierConnector()
    const failingConnector = Object.freeze({
      ...connector,
      refreshHealth: async (...args: Parameters<typeof connector.refreshHealth>) => {
        await database.query(
          `
UPDATE supplier_accounts
SET status = 'disabled', updated_at = NOW()
WHERE supplier_user_id = '10000000-0000-0000-0000-000000000301'
`,
        )
        void args
        throw new Error('token=raw-secret connectorAccountRef=raw-ref')
      },
    })
    const service = createSupplierService({ repository, connector: failingConnector, authorizationUrlPolicy: mockAuthorizationUrlPolicy })
    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    const refresh = service.refreshHealthByAccountId({ supplierAccountId: completed.account.id })

    await expect(refresh).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: 'supplier_connector_operation_failed' }),
        expect.objectContaining({ message: 'supplier_cleanup_operation_failed' }),
      ],
    })
    await expect(refresh).rejects.not.toThrow(/raw-secret|raw-ref|token|connectorAccountRef/)
    const accountViews = await service.listAccountViews('10000000-0000-0000-0000-000000000301')

    expect(accountViews[0]).toMatchObject({ status: 'disabled' })
  })

  test('keeps private refs in DB while list and refresh account views redact private columns and raw internals', async () => {
    const database = await createMigratedDatabase()
    await createSupplierUser(database)
    const connector = Object.freeze({
      ...createMockSupplierConnector(),
      completeConnection: async (): ReturnType<ReturnType<typeof createMockSupplierConnector>['completeConnection']> =>
        Object.freeze({
          status: 'connected' as const,
          provider: 'openai' as const,
          connectorType: 'cliproxy_sidecar' as const,
          connectorAccountRef: 'sidecar-account-private-redaction-parity-1',
          encryptedCredentialRef: 'kms://credential-private-redaction-parity-1',
          accountLabel: 'Parity Account',
          connectedAt: '2026-04-25T00:00:00.000Z',
        }),
      refreshHealth: async (): ReturnType<ReturnType<typeof createMockSupplierConnector>['refreshHealth']> =>
        Object.freeze({
          status: 'checked' as const,
          healthState: 'healthy' as const,
          supportedModels: Object.freeze(['gpt-5.5']),
          checkedAt: '2026-04-25T00:01:00.000Z',
          lastTokenRefreshAt: '2026-04-25T00:01:00.000Z',
          cooldownUntil: null,
          safeMessage:
            'authorization=Bearer parity-secret token=parity-secret connectorAccountRef=sidecar-account-private-redaction-parity-1 encryptedCredentialRef=kms://credential-private-redaction-parity-1 connectorSessionRef=mock-session:parity completionReservationToken=parity-reservation-token',
        }),
    })
    const service = createSupplierService({
      repository: createSupplierRepository(database as DatabaseClient),
      connector,
      authorizationUrlPolicy: mockAuthorizationUrlPolicy,
    })

    const started = await service.startConnection({ supplierUserId: '10000000-0000-0000-0000-000000000301', provider: 'openai' })
    const completed = await service.completeConnection({
      supplierUserId: '10000000-0000-0000-0000-000000000301',
      provider: 'openai',
      connectorSessionRef: started.connectorSessionRef,
    })

    const persistedPrivateRefs = await database.query<{ connector_account_ref: string; encrypted_credential_ref: string | null }>(
      'SELECT connector_account_ref, encrypted_credential_ref FROM supplier_accounts WHERE id = $1',
      [completed.account.id],
    )
    const listView = await service.listAccountViews('10000000-0000-0000-0000-000000000301')
    const refreshed = await service.refreshHealthByAccountId({ supplierAccountId: completed.account.id })

    expect(persistedPrivateRefs.rows[0]).toEqual({
      connector_account_ref: 'sidecar-account-private-redaction-parity-1',
      encrypted_credential_ref: 'kms://credential-private-redaction-parity-1',
    })
    expect(listView[0]).not.toHaveProperty('connectorAccountRef')
    expect(listView[0]).not.toHaveProperty('encryptedCredentialRef')
    expect(refreshed.account).not.toHaveProperty('connectorAccountRef')
    expect(refreshed.account).not.toHaveProperty('encryptedCredentialRef')

    const serializedListView = JSON.stringify(listView[0])
    const serializedRefreshView = JSON.stringify(refreshed)

    expect(serializedListView).not.toMatch(
      /connector_account_ref|encrypted_credential_ref|sidecar-account-private-redaction-parity-1|kms:\/\/credential-private-redaction-parity-1|mock-session:parity|parity-reservation-token|parity-secret|Bearer\s+parity-secret/i,
    )
    expect(serializedRefreshView).not.toMatch(
      /sidecar-account-private-redaction-parity-1|kms:\/\/credential-private-redaction-parity-1|mock-session:parity|parity-reservation-token|parity-secret|Bearer\s+parity-secret/i,
    )
    expect(refreshed.safeMessage).toContain('[redacted]')
  })
})
