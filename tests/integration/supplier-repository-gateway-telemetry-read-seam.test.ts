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
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:00.000Z',
    })
    await repository.createGatewayRequest({
      id: gatewayRequestB,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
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
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-28T00:00:01.000Z',
    })
    await repository.createGatewayRequest({
      id: gatewayRequestB,
      supplierUserId: '10000000-0000-0000-0000-000000000501',
      supplierAccountId: '20000000-0000-0000-0000-000000000501',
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

})
