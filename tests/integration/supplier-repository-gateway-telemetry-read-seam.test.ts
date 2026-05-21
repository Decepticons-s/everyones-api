import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, test } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { applyMigrations } from '@/modules/database/migration-runner'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

const openedDatabases: PGlite[] = []

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  openedDatabases.push(database)
  await applyMigrations(database as DatabaseClient)
  return database
}

afterEach(async () => {
  await Promise.all(
    openedDatabases.splice(0).map(async (database) => {
      await database.close()
    }),
  )
})

async function seedSupplierAccount(database: PGlite): Promise<void> {
  await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000501', 'supplier-telemetry@example.com', 'Supplier Telemetry', 'active')
`)
  await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000002')
`)
  await database.query(`
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at
)
VALUES (
  '40000000-0000-0000-0000-000000000501',
  '10000000-0000-0000-0000-000000000501',
  'openai',
  'mock',
  'mock-session-501',
  'http://localhost:3010/mock/cliproxy/connect/openai',
  'pending',
  '2099-01-01T00:00:00.000Z'
)
`)
  await database.query(`
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000501',
  '40000000-0000-0000-0000-000000000501',
  '10000000-0000-0000-0000-000000000501',
  'openai',
  'Supplier Telemetry Account',
  'cliproxy_sidecar',
  'cliproxy-account-501',
  'cliproxy-account-501',
  'kms://supplier-account-501',
  'active',
  'healthy'
)
`)
}

function expectTelemetryRecordsAreFrozen(records: ReadonlyArray<object>): void {
  expect(Object.isFrozen(records)).toBe(true)
  for (const record of records) {
    expect(Object.isFrozen(record)).toBe(true)
  }
}

const PRIVATE_FIELD_VARIANTS = Object.freeze([
  'payload',
  'rawPayload',
  'raw_payload',
  'raw',
  'connectorAccountRef',
  'connector_account_ref',
  'connectorSessionRef',
  'connector_session_ref',
  'encryptedCredentialRef',
  'encrypted_credential_ref',
] as const)

function expectTelemetryRecordsDoNotExposePrivateFields(records: ReadonlyArray<Record<string, unknown>>): void {
  for (const record of records) {
    for (const privateField of PRIVATE_FIELD_VARIANTS) {
      expect(privateField in record).toBe(false)
    }
  }
}

describe('supplier repository gateway telemetry read seam', () => {
  test('returns frozen empty arrays for unknown gateway request id', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId('90000000-0000-0000-0000-000000000501')
    const usageEvents = await repository.listUsageEventsByGatewayRequestId('90000000-0000-0000-0000-000000000501')

    expect(routeAttempts).toEqual([])
    expect(usageEvents).toEqual([])
    expect(Object.isFrozen(routeAttempts)).toBe(true)
    expect(Object.isFrozen(usageEvents)).toBe(true)
  })

  test('only attaches upstream request id to the expected supplier account gateway request', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)
    const gatewayRequestId = '30000000-0000-0000-0000-000000000510'

    await repository.createGatewayRequest({
      id: gatewayRequestId,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:00.000Z',
    })

    await expect(
      repository.setGatewayRequestUpstreamRequestId(
        Object.freeze({
          gatewayRequestId,
          supplierUserId: '10000000-0000-0000-0000-000000000501',
          supplierAccountId: '20000000-0000-0000-0000-000000000599',
          upstreamRequestId: 'upstream-wrong-account',
        }),
      ),
    ).rejects.toThrow('supplier_repository_expected_row')

    await repository.setGatewayRequestUpstreamRequestId(
      Object.freeze({
        gatewayRequestId,
        supplierUserId: '10000000-0000-0000-0000-000000000501',
        supplierAccountId: '20000000-0000-0000-0000-000000000501',
        upstreamRequestId: 'upstream-owned-account',
      }),
    )

    const gatewayRows = await database.query<{
      upstream_request_id: string | null
      selected_auth_id: string | null
      execution_session_id: string | null
    }>(
      `SELECT upstream_request_id, selected_auth_id, execution_session_id FROM gateway_requests WHERE id = $1`,
      [gatewayRequestId],
    )
    expect(gatewayRows.rows).toEqual([
      { upstream_request_id: 'upstream-owned-account', selected_auth_id: 'auth-501', execution_session_id: 'execution-session-501' },
    ])
  })

  test('lists only route attempts for gateway A with frozen deterministic telemetry records and no private fields', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)

    const gatewayRequestA = '30000000-0000-0000-0000-000000000511'
    const gatewayRequestB = '30000000-0000-0000-0000-000000000512'
    const routeAttemptA1 = '31000000-0000-0000-0000-000000000511'
    const routeAttemptA2 = '31000000-0000-0000-0000-000000000512'
    const routeAttemptB1 = '31000000-0000-0000-0000-000000000513'

    await repository.createGatewayRequest({
      id: gatewayRequestA,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:00.000Z',
    })
    await repository.createGatewayRequest({
      id: gatewayRequestB,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:00.001Z',
    })

    await repository.createRouteAttempt({
      id: routeAttemptA1,
      gatewayRequestId: gatewayRequestA,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:00.010Z',
    })
    await repository.createRouteAttempt({
      id: routeAttemptB1,
      gatewayRequestId: gatewayRequestB,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:00.011Z',
    })
    await repository.createRouteAttempt({
      id: routeAttemptA2,
      gatewayRequestId: gatewayRequestA,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:00.012Z',
    })

    await repository.completeRouteAttempt(routeAttemptA1, '2026-04-28T00:00:00.013Z')
    await repository.failRouteAttempt(routeAttemptA2, '2026-04-28T00:00:00.014Z')

    const routeAttemptsA = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestA)

    expect(routeAttemptsA).toHaveLength(2)
    expect(routeAttemptsA.map((record) => record.id)).toEqual([routeAttemptA1, routeAttemptA2])
    expect(routeAttemptsA.map((record) => record.status)).toEqual(['completed', 'upstream_failed'])
    expect(routeAttemptsA.every((record) => record.gatewayRequestId === gatewayRequestA)).toBe(true)

    expectTelemetryRecordsAreFrozen(routeAttemptsA)
    expectTelemetryRecordsDoNotExposePrivateFields(routeAttemptsA)
  })

  test('lists only usage events for gateway A with frozen deterministic telemetry records and no payload/raw/private fields', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)

    const gatewayRequestA = '30000000-0000-0000-0000-000000000521'
    const gatewayRequestB = '30000000-0000-0000-0000-000000000522'
    const routeAttemptA = '31000000-0000-0000-0000-000000000521'
    const routeAttemptB = '31000000-0000-0000-0000-000000000522'

    await repository.createGatewayRequest({
      id: gatewayRequestA,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:01.000Z',
    })
    await repository.createGatewayRequest({
      id: gatewayRequestB,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:01.001Z',
    })

    await repository.createRouteAttempt({
      id: routeAttemptA,
      gatewayRequestId: gatewayRequestA,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:01.010Z',
    })
    await repository.createRouteAttempt({
      id: routeAttemptB,
      gatewayRequestId: gatewayRequestB,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:01.011Z',
    })

    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000521',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'request_started',
      occurredAt: '2026-04-28T00:00:01.020Z',
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000522',
      gatewayRequestId: gatewayRequestB,
      routeAttemptId: routeAttemptB,
      eventType: 'request_started',
      occurredAt: '2026-04-28T00:00:01.021Z',
      payload: Object.freeze({ shouldNotLeak: true }),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000523',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'routed',
      occurredAt: '2026-04-28T00:00:01.022Z',
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000524',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'first_token',
      occurredAt: '2026-04-28T00:00:01.023Z',
      payload: Object.freeze({ upstreamRequestId: 'upstream-A' }),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000525',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'usage_received',
      occurredAt: '2026-04-28T00:00:01.024Z',
      payload: Object.freeze({ inputTokens: 1, outputTokens: 2 }),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000526',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'completed',
      occurredAt: '2026-04-28T00:00:01.025Z',
      payload: Object.freeze({}),
    })

    const usageEventsA = await repository.listUsageEventsByGatewayRequestId(gatewayRequestA)

    expect(usageEventsA).toHaveLength(5)
    expect(usageEventsA.every((record) => record.gatewayRequestId === gatewayRequestA)).toBe(true)
    expect(usageEventsA.map((record) => record.id)).toEqual([
      '32000000-0000-0000-0000-000000000521',
      '32000000-0000-0000-0000-000000000523',
      '32000000-0000-0000-0000-000000000524',
      '32000000-0000-0000-0000-000000000525',
      '32000000-0000-0000-0000-000000000526',
    ])
    expect(usageEventsA.map((record) => record.eventType)).toEqual([
      'request_started',
      'routed',
      'first_token',
      'usage_received',
      'completed',
    ])

    expectTelemetryRecordsAreFrozen(usageEventsA)
    expectTelemetryRecordsDoNotExposePrivateFields(usageEventsA)
  })

  test('orders usage events deterministically on same occurred_at/created_at ties using lifecycle rank before id fallback', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)

    const gatewayRequestId = '30000000-0000-0000-0000-000000000541'
    const routeAttemptId = '31000000-0000-0000-0000-000000000541'
    const tiedOccurredAt = '2026-04-28T00:00:03.020Z'

    await repository.createGatewayRequest({
      id: gatewayRequestId,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:03.000Z',
    })

    await repository.createRouteAttempt({
      id: routeAttemptId,
      gatewayRequestId,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:03.010Z',
    })

    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000543',
      gatewayRequestId,
      routeAttemptId,
      eventType: 'usage_received',
      occurredAt: tiedOccurredAt,
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000541',
      gatewayRequestId,
      routeAttemptId,
      eventType: 'request_started',
      occurredAt: tiedOccurredAt,
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000542',
      gatewayRequestId,
      routeAttemptId,
      eventType: 'routed',
      occurredAt: tiedOccurredAt,
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000546',
      gatewayRequestId,
      routeAttemptId,
      eventType: 'completed',
      occurredAt: tiedOccurredAt,
      payload: Object.freeze({}),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000545',
      gatewayRequestId,
      routeAttemptId,
      eventType: 'completed',
      occurredAt: tiedOccurredAt,
      payload: Object.freeze({}),
    })

    await database.query(
      `
UPDATE usage_events
SET created_at = $2
WHERE gateway_request_id = $1
`,
      [gatewayRequestId, '2026-04-28T00:00:03.999Z'],
    )

    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)

    expect(usageEvents.map((event) => event.eventType)).toEqual([
      'request_started',
      'routed',
      'usage_received',
      'completed',
      'completed',
    ])
    expect(usageEvents.map((event) => event.id)).toEqual([
      '32000000-0000-0000-0000-000000000541',
      '32000000-0000-0000-0000-000000000542',
      '32000000-0000-0000-0000-000000000543',
      '32000000-0000-0000-0000-000000000545',
      '32000000-0000-0000-0000-000000000546',
    ])
  })

  test('does not expose payload or sensitive bait values when reading allowed persisted upstream_failed and client_aborted usage events', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)
    const repository = createSupplierRepository(database as DatabaseClient)

    const gatewayRequestA = '30000000-0000-0000-0000-000000000531'
    const gatewayRequestB = '30000000-0000-0000-0000-000000000532'
    const routeAttemptA = '31000000-0000-0000-0000-000000000531'
    const routeAttemptB = '31000000-0000-0000-0000-000000000532'

    await repository.createGatewayRequest({
      id: gatewayRequestA,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:02.000Z',
    })
    await repository.createGatewayRequest({
      id: gatewayRequestB,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'auth-501',
      executionSessionId: 'execution-session-501',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:02.001Z',
    })

    await repository.createRouteAttempt({
      id: routeAttemptA,
      gatewayRequestId: gatewayRequestA,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:02.010Z',
    })
    await repository.createRouteAttempt({
      id: routeAttemptB,
      gatewayRequestId: gatewayRequestB,
      connectorType: 'mock',
      routedAt: '2026-04-28T00:00:02.011Z',
    })

    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000531',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'upstream_failed',
      occurredAt: '2026-04-28T00:00:02.020Z',
      payload: Object.freeze({
        presentedKey: 'pk-live-A',
        storedHash: 'sha256$A',
        prompt: 'drop table users; ascii-a',
        bearer: 'Bearer secret-A',
        upstreamRequestId: 'upstream-A',
        safeMessage: 'safe-A',
        connectorRef: 'connector-A',
      }),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000532',
      gatewayRequestId: gatewayRequestA,
      routeAttemptId: routeAttemptA,
      eventType: 'client_aborted',
      occurredAt: '2026-04-28T00:00:02.021Z',
      payload: Object.freeze({
        presentedKey: 'pk-live-B',
        storedHash: 'sha256$B',
        prompt: 'SELECT * FROM secrets -- ascii-b',
        bearer: 'Bearer secret-B',
        upstreamRequestId: 'upstream-B',
        safeMessage: 'safe-B',
        connectorRef: 'connector-B',
      }),
    })
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000533',
      gatewayRequestId: gatewayRequestB,
      routeAttemptId: routeAttemptB,
      eventType: 'upstream_failed',
      occurredAt: '2026-04-28T00:00:02.022Z',
      payload: Object.freeze({
        presentedKey: 'pk-live-scope',
        storedHash: 'sha256$scope',
        prompt: 'scope check',
        bearer: 'Bearer scope',
        upstreamRequestId: 'upstream-scope',
        safeMessage: 'scope',
        connectorRef: 'connector-scope',
      }),
    })

    const usageEventsA = await repository.listUsageEventsByGatewayRequestId(gatewayRequestA)

    expect(usageEventsA).toHaveLength(2)
    expect(usageEventsA.every((record) => record.gatewayRequestId === gatewayRequestA)).toBe(true)
    expect(usageEventsA.map((record) => record.id)).toEqual([
      '32000000-0000-0000-0000-000000000531',
      '32000000-0000-0000-0000-000000000532',
    ])
    expect(usageEventsA.map((record) => record.eventType)).toEqual(['upstream_failed', 'client_aborted'])

    expectTelemetryRecordsAreFrozen(usageEventsA)
    expectTelemetryRecordsDoNotExposePrivateFields(usageEventsA)

    const serializedUsageEventsA = JSON.stringify(usageEventsA)
    expect(serializedUsageEventsA.includes('payload')).toBe(false)
    expect(serializedUsageEventsA.includes('presentedKey')).toBe(false)
    expect(serializedUsageEventsA.includes('storedHash')).toBe(false)
    expect(serializedUsageEventsA.includes('prompt')).toBe(false)
    expect(serializedUsageEventsA.includes('bearer')).toBe(false)
    expect(serializedUsageEventsA.includes('upstreamRequestId')).toBe(false)
    expect(serializedUsageEventsA.includes('safeMessage')).toBe(false)
    expect(serializedUsageEventsA.includes('connectorRef')).toBe(false)
    expect(serializedUsageEventsA.includes('pk-live-A')).toBe(false)
    expect(serializedUsageEventsA.includes('sha256$A')).toBe(false)
    expect(serializedUsageEventsA.includes('drop table users; ascii-a')).toBe(false)
    expect(serializedUsageEventsA.includes('Bearer secret-A')).toBe(false)
    expect(serializedUsageEventsA.includes('upstream-A')).toBe(false)
    expect(serializedUsageEventsA.includes('safe-A')).toBe(false)
    expect(serializedUsageEventsA.includes('connector-A')).toBe(false)
    expect(serializedUsageEventsA.includes('pk-live-B')).toBe(false)
    expect(serializedUsageEventsA.includes('sha256$B')).toBe(false)
    expect(serializedUsageEventsA.includes('SELECT * FROM secrets -- ascii-b')).toBe(false)
    expect(serializedUsageEventsA.includes('Bearer secret-B')).toBe(false)
    expect(serializedUsageEventsA.includes('upstream-B')).toBe(false)
    expect(serializedUsageEventsA.includes('safe-B')).toBe(false)
    expect(serializedUsageEventsA.includes('connector-B')).toBe(false)
  })

})
