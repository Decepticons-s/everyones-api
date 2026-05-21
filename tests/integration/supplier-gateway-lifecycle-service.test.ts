import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test, vi } from 'vitest'

import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'
import type { ConnectorStreamEvent } from '@/modules/connector/supplier-connector'
import { applyMigrations } from '@/modules/database/migration-runner'
import { createGatewayChatCompletionsService } from '@/modules/gateway/gateway-chat-completions-service'
import type { InternalGatewayStreamFrame } from '@/modules/gateway/gateway-stream-event-mapper'
import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'
import { createSupplierGatewayLifecycleService } from '@/modules/suppliers/supplier-gateway-lifecycle-service'
import { createSupplierStreamingService } from '@/modules/suppliers/supplier-streaming-service'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

async function seedSupplierAccount(database: PGlite): Promise<void> {
  await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000401', 'supplier-stream@example.com', 'Supplier Stream', 'active')
`)
  await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-000000000002')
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
  '40000000-0000-0000-0000-000000000401',
  '10000000-0000-0000-0000-000000000401',
  'openai',
  'mock',
  'mock-session-401',
  'https://localhost:3010/mock/cliproxy/connect/openai',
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
  '20000000-0000-0000-0000-000000000401',
  '40000000-0000-0000-0000-000000000401',
  '10000000-0000-0000-0000-000000000401',
  'openai',
  'Supplier Stream Account',
  'cliproxy_sidecar',
  'cliproxy-account-401',
  'cliproxy-account-401',
  'kms://supplier-account-401',
  'active',
  'healthy'
)
`)
}

async function collectEvents(stream: AsyncIterable<ConnectorStreamEvent>): Promise<readonly ConnectorStreamEvent[]> {
  const events: ConnectorStreamEvent[] = []
  for await (const event of stream) {
    events.push(event)
  }
  return Object.freeze(events)
}

async function collectGatewayFrames(stream: AsyncIterable<InternalGatewayStreamFrame>): Promise<readonly InternalGatewayStreamFrame[]> {
  const frames: InternalGatewayStreamFrame[] = []
  for await (const frame of stream) {
    frames.push(frame)
  }
  return Object.freeze(frames)
}

function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error
  }

  return new Error('unexpected_non_error_throw')
}

async function waitForClientAbortedPersistence(database: PGlite, timeoutMs = 500): Promise<void> {
  const pollIntervalMs = 20
  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs))

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const gatewayStatus = await database.query<{ status: string }>('SELECT status FROM gateway_requests ORDER BY created_at, id LIMIT 1')
    const usageCounts = await database.query<{ client_aborted_count: string }>(`
SELECT COUNT(*) FILTER (WHERE event_type = 'client_aborted')::text AS client_aborted_count
FROM usage_events
`)

    const hasClientAbortedGateway = gatewayStatus.rows[0]?.status === 'client_aborted'
    const hasClientAbortedUsage = usageCounts.rows[0]?.client_aborted_count === '1'
    if (hasClientAbortedGateway && hasClientAbortedUsage) {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
  }

  throw new Error('timed_out_waiting_for_client_aborted_persistence')
}

describe('supplier gateway lifecycle service', () => {
  test('rethrows generic connector error when terminal failure persistence throws during stream catch path', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const streamFailureMessage = 'raw_connector_internal: token=secret'
    const repositoryFailureMessage = 'raw_db_internal: duplicate key details'
    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        yield Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-throw-400' })
        throw new Error(streamFailureMessage)
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const repositoryWithTerminalFailure = Object.freeze({
      ...repository,
      failRouteAttempt: async () => {
        throw new Error(repositoryFailureMessage)
      },
    })

    const lifecycleService = createSupplierGatewayLifecycleService({ repository: repositoryWithTerminalFailure, streamingService })

    const collectedEvents = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    ).then(
      (events) => Object.freeze({ events, error: null as Error | null }),
      (error: unknown) => Object.freeze({ events: Object.freeze([]) as readonly ConnectorStreamEvent[], error: toError(error) }),
    )

    expect(collectedEvents.events.map((event) => event.type)).toEqual([])
    expect(collectedEvents.error).toBeInstanceOf(Error)
    expect(collectedEvents.error?.message).toBe('supplier_connector_operation_failed')
    expect(collectedEvents.error?.message).not.toContain(streamFailureMessage)
    expect(collectedEvents.error?.message).not.toContain(repositoryFailureMessage)
  })

  test('marks gateway and route upstream_failed when stream throws mid-stream and rethrows generic error', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const thrownErrorMessage = 'raw_connector_internal: token=secret'
    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        yield Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-throw-401' })
        yield Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'x' })
        throw new Error(thrownErrorMessage)
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const collectedEvents = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    ).then(
      (events) => Object.freeze({ events, error: null as Error | null }),
      (error: unknown) => Object.freeze({ events: Object.freeze([]) as readonly ConnectorStreamEvent[], error: toError(error) }),
    )

    expect(collectedEvents.events.map((event) => event.type)).toEqual([])
    expect(collectedEvents.error).toBeInstanceOf(Error)
    expect(collectedEvents.error?.message).toBe('supplier_connector_operation_failed')
    expect(collectedEvents.error?.message).not.toContain(thrownErrorMessage)

    const gateway = await database.query<{ status: string }>('SELECT status FROM gateway_requests')
    expect(gateway.rows).toEqual([{ status: 'upstream_failed' }])

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'upstream_failed' }])

    const usage = await database.query<{ event_type: string; payload: unknown }>(`
SELECT event_type, payload
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'upstream_failed'])

    const upstreamFailedUsageEvent = usage.rows.find((row) => row.event_type === 'upstream_failed')
    expect(upstreamFailedUsageEvent?.payload).toEqual({
      attemptNumber: 1,
      routeReason: 'initial_attempt',
      retryEligible: false,
      retryable: false,
      afterFirstToken: true,
      failureCode: 'stream_iteration_failed',
      safeMessage: 'stream iteration failed',
    })
  })

  test('streams through gateway chat completions adapter into lifecycle with mocked connector', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-410' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'hello' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.002Z', delta: ' world' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:00.003Z',
          usage: Object.freeze({ inputTokens: 3, outputTokens: 4, billableUnits: 7 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const gatewayResult = gatewayService.handleInternalRequest({
      rawBody: {
        model: ' gpt-5.5 ',
        stream: true,
        messages: [{ role: 'user', content: ' hello mocked stream ' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
    })

    expect(gatewayResult.ok).toBe(true)
    if (!gatewayResult.ok) {
      throw new Error('expected valid gateway result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of gatewayResult.stream) {
      frames.push(frame)
    }

    expect(frames.map((frame) => frame.type)).toEqual(['delta', 'delta', 'usage', 'done'])
    expect(frames.filter((frame) => frame.type === 'delta').map((frame) => frame.delta ?? '')).toEqual(['hello', ' world'])

    const gateway = await database.query<{ id: string; status: string; selected_auth_id: string | null; execution_session_id: string | null }>(
      'SELECT id, status, selected_auth_id, execution_session_id FROM gateway_requests',
    )
    expect(gateway.rows).toHaveLength(1)
    expect(gateway.rows[0]).toMatchObject({
      status: 'completed',
      selected_auth_id: 'cliproxy-account-401',
      execution_session_id: 'execution-session-410',
    })

    const gatewayRequestId = gateway.rows[0]?.id
    expect(gatewayRequestId).toBeTruthy()
    if (!gatewayRequestId) {
      throw new Error('expected gateway request id')
    }

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
    expect(routeAttempts.map((row) => row.status)).toEqual(['completed'])

    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)
    expect(usageEvents.map((row) => row.eventType)).toEqual(['request_started', 'routed', 'first_token', 'usage_received', 'completed'])
  })

  test('streams through internal authenticated gateway path and persists lifecycle/usage seams', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-420' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'safe' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.002Z', delta: ' frame' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:00.003Z',
          usage: Object.freeze({ inputTokens: 5, outputTokens: 6, billableUnits: 11 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const authenticateInternalRequest = vi.fn(async () => Object.freeze({ ok: true as const, model: 'gpt-5.5' as const }))
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const gatewayResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: ' gpt-5.5 ',
        stream: true,
        messages: [{ role: 'user', content: ' hello internal auth stream ' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: 'eak_test_presented_key',
      storedHash: 'stored_hash_not_used_by_stub',
      buyerApiKeyStatus: 'active',
    })

    expect(gatewayResult.ok).toBe(true)
    if (!gatewayResult.ok) {
      throw new Error('expected valid internal authenticated gateway result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of gatewayResult.stream) {
      frames.push(frame)
    }

    expect(frames).toEqual([
      { type: 'delta', delta: 'safe' },
      { type: 'delta', delta: ' frame' },
      { type: 'usage', promptTokens: 5, completionTokens: 6 },
      { type: 'done' },
    ])
    const serializedFrames = JSON.stringify(frames)
    expect(serializedFrames).not.toContain('upstreamRequestId')
    expect(serializedFrames).not.toContain('usage_received')
    expect(serializedFrames).not.toContain('presentedKey')
    expect(serializedFrames).not.toContain('storedHash')
    expect(serializedFrames).not.toContain('eak_test_presented_key')
    expect(serializedFrames).not.toContain('stored_hash_not_used_by_stub')

    const gateway = await database.query<{ id: string; status: string }>('SELECT id, status FROM gateway_requests')
    expect(gateway.rows).toHaveLength(1)
    expect(gateway.rows[0]?.status).toBe('completed')

    const gatewayRequestId = gateway.rows[0]?.id
    expect(gatewayRequestId).toBeTruthy()
    if (!gatewayRequestId) {
      throw new Error('expected gateway request id')
    }

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
    expect(routeAttempts.map((row) => row.status)).toEqual(['completed'])

    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)
    expect(usageEvents.map((row) => row.eventType)).toEqual(['request_started', 'routed', 'first_token', 'usage_received', 'completed'])
  })

  test('uses default internal auth composer with real buyer key material and persists completed lifecycle', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const material = await createBuyerApiKeyMaterial()
    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:05.000Z', upstreamRequestId: 'upstream-425' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:05.001Z', delta: 'auth' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:05.002Z', delta: ' ok' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:05.003Z',
          usage: Object.freeze({ inputTokens: 4, outputTokens: 5, billableUnits: 9 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:05.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const gatewayResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        stream: true,
        messages: [{ role: 'user', content: 'default auth path' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: material.plaintextKey,
      storedHash: material.hash,
      buyerApiKeyStatus: 'active',
    })

    expect(gatewayResult.ok).toBe(true)
    if (!gatewayResult.ok) {
      throw new Error('expected valid internal authenticated gateway result via default auth composer')
    }

    const frames = await collectGatewayFrames(gatewayResult.stream)
    expect(frames).toEqual([
      { type: 'delta', delta: 'auth' },
      { type: 'delta', delta: ' ok' },
      { type: 'usage', promptTokens: 4, completionTokens: 5 },
      { type: 'done' },
    ])

    const gatewayRows = await database.query<{ id: string; status: string }>('SELECT id, status FROM gateway_requests ORDER BY created_at, id')
    expect(gatewayRows.rows).toHaveLength(1)
    expect(gatewayRows.rows[0]?.status).toBe('completed')

    const gatewayRequestId = gatewayRows.rows[0]?.id
    expect(gatewayRequestId).toBeTruthy()
    if (!gatewayRequestId) {
      throw new Error('expected gateway request id')
    }

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
    expect(routeAttempts.map((row) => row.status)).toEqual(['completed'])

    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)
    expect(usageEvents.map((row) => row.eventType)).toEqual(['request_started', 'routed', 'first_token', 'usage_received', 'completed'])

    const serializedFrames = JSON.stringify(frames)
    expect(serializedFrames).not.toContain(material.plaintextKey)
    expect(serializedFrames).not.toContain(material.hash)
    expect(serializedFrames).not.toContain('upstream-425')
    expect(serializedFrames).not.toContain('upstreamRequestId')

    const serializedRouteAttempts = JSON.stringify(routeAttempts)
    expect(serializedRouteAttempts).not.toContain(material.plaintextKey)
    expect(serializedRouteAttempts).not.toContain(material.hash)
    expect(serializedRouteAttempts).not.toContain('upstream-425')

    const serializedUsageEvents = JSON.stringify(usageEvents)
    expect(serializedUsageEvents).not.toContain(material.plaintextKey)
    expect(serializedUsageEvents).not.toContain(material.hash)
    expect(serializedUsageEvents).not.toContain('upstream-425')
  })

  test('rejects default internal auth when presented key is invalid and skips connector execution', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const material = await createBuyerApiKeyMaterial()
    const baseConnector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:06.000Z', upstreamRequestId: 'upstream-426' }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:06.001Z' }),
      ]),
    })
    const executeStreamingRequestSpy = vi.fn((request) => baseConnector.executeStreamingRequest(request))

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({
      repository,
      connector: {
        executeStreamingRequest: executeStreamingRequestSpy,
      },
    })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const rejectedResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        stream: true,
        messages: [{ role: 'user', content: 'default auth rejection path' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: `${material.plaintextKey}_wrong`,
      storedHash: material.hash,
      buyerApiKeyStatus: 'active',
    })

    expect(rejectedResult).toEqual({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
    expect(executeStreamingRequestSpy).not.toHaveBeenCalled()

    const gatewayCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM gateway_requests')
    expect(gatewayCount.rows[0]?.count).toBe('0')

    const routeCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM route_attempts')
    expect(routeCount.rows[0]?.count).toBe('0')

    const usageCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM usage_events')
    expect(usageCount.rows[0]?.count).toBe('0')
  })

  test('internal consumer read seams return filtered telemetry for authenticated gateway request id (stubbed auth boundary)', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:10.000Z', upstreamRequestId: 'upstream-430' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:10.001Z', delta: 'internal' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:10.002Z', delta: ' telemetry' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:10.003Z',
          usage: Object.freeze({ inputTokens: 7, outputTokens: 8, billableUnits: 15 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:10.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const authenticateInternalRequest = vi.fn(async () => Object.freeze({ ok: true as const, model: 'gpt-5.5' as const }))
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const baitPresentedKey = 'eak_test_presented_key_read_bait'
    const baitStoredHash = 'stored_hash_read_bait'

    const gatewayResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: ' gpt-5.5 ',
        stream: true,
        messages: [{ role: 'user', content: ' hello internal telemetry consumer ' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: baitPresentedKey,
      storedHash: baitStoredHash,
      buyerApiKeyStatus: 'active',
    })

    expect(gatewayResult.ok).toBe(true)
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    if (!gatewayResult.ok) {
      throw new Error('expected valid internal authenticated gateway result')
    }

    const frames: InternalGatewayStreamFrame[] = []
    for await (const frame of gatewayResult.stream) {
      frames.push(frame)
    }
    expect(frames.map((frame) => frame.type)).toEqual(['delta', 'delta', 'usage', 'done'])

    const gatewayRows = await database.query<{ id: string; status: string }>('SELECT id, status FROM gateway_requests ORDER BY created_at, id')
    expect(gatewayRows.rows).toHaveLength(1)

    const gatewayRequestId = gatewayRows.rows[0]?.id
    expect(gatewayRequestId).toBeTruthy()
    expect(gatewayRows.rows[0]?.status).toBe('completed')
    if (!gatewayRequestId) {
      throw new Error('expected gateway request id')
    }

    const unrelatedGatewayRequestId = '30000000-0000-0000-0000-000000000431'
    const unrelatedRouteAttemptId = '31000000-0000-0000-0000-000000000431'
    await repository.createGatewayRequest({
      id: unrelatedGatewayRequestId,
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      buyerUserId: null,
      buyerApiKeyId: null,
      selectedTier: 'plus',
      selectedAuthId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-431',
      provider: 'openai',
      model: 'gpt-5.5',
      startedAt: '2026-04-27T00:00:11.000Z',
    })
    await repository.createRouteAttempt({
      id: unrelatedRouteAttemptId,
      gatewayRequestId: unrelatedGatewayRequestId,
      connectorType: 'mock',
      routedAt: '2026-04-27T00:00:11.001Z',
    })
    await repository.completeRouteAttempt(unrelatedRouteAttemptId, '2026-04-27T00:00:11.002Z')
    await repository.appendUsageEvent({
      id: '32000000-0000-0000-0000-000000000431',
      gatewayRequestId: unrelatedGatewayRequestId,
      routeAttemptId: unrelatedRouteAttemptId,
      eventType: 'request_started',
      occurredAt: '2026-04-27T00:00:11.003Z',
      payload: Object.freeze({ presentedKey: baitPresentedKey, storedHash: baitStoredHash }),
    })

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)

    expect(routeAttempts).toHaveLength(1)
    expect(routeAttempts.every((row) => row.gatewayRequestId === gatewayRequestId)).toBe(true)
    expect(routeAttempts.map((row) => row.status)).toEqual(['completed'])

    expect(usageEvents).toHaveLength(5)
    expect(usageEvents.every((row) => row.gatewayRequestId === gatewayRequestId)).toBe(true)
    const targetEventTypes = usageEvents.map((row) => row.eventType)
    expect(targetEventTypes).toEqual(['request_started', 'routed', 'first_token', 'usage_received', 'completed'])
    expect(targetEventTypes.filter((eventType) => eventType === 'completed')).toHaveLength(1)
    expect(targetEventTypes[targetEventTypes.length - 1]).toBe('completed')
    expect(targetEventTypes).not.toContain('upstream_failed')
    expect(targetEventTypes).not.toContain('client_aborted')

    const rawUsageRows = await database.query<{ event_type: string; payload: unknown }>(`
SELECT event_type, payload
FROM usage_events
WHERE gateway_request_id = $1
ORDER BY created_at, id
`, [gatewayRequestId])
    expect(rawUsageRows.rows).toHaveLength(5)

    const serializedRawUsageRows = JSON.stringify(rawUsageRows.rows)
    expect(serializedRawUsageRows).not.toContain('presentedKey')
    expect(serializedRawUsageRows).not.toContain('storedHash')
    expect(serializedRawUsageRows).not.toContain(baitPresentedKey)
    expect(serializedRawUsageRows).not.toContain(baitStoredHash)
    expect(serializedRawUsageRows).toContain('upstreamRequestId')
    expect(serializedRawUsageRows).toContain('upstream-430')
    expect(serializedRawUsageRows).not.toContain('hello internal telemetry consumer')
    expect(serializedRawUsageRows).not.toContain('10000000-0000-0000-0000-000000000401')
    expect(serializedRawUsageRows).not.toContain('20000000-0000-0000-0000-000000000401')

    const serializedTelemetry = JSON.stringify(Object.freeze({ routeAttempts, usageEvents }))
    expect(serializedTelemetry).not.toContain('presentedKey')
    expect(serializedTelemetry).not.toContain('storedHash')
    expect(serializedTelemetry).not.toContain(baitPresentedKey)
    expect(serializedTelemetry).not.toContain(baitStoredHash)
  })

  test('marks authenticated gateway telemetry upstream_failed for pre-first-token connector throw with safe generic failure', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const baitPresentedKey = 'eak_test_presented_key_prefirst_fail_bait'
    const baitStoredHash = 'stored_hash_prefirst_fail_bait'
    const baitPrompt = 'prompt_leak_bait_prefirst_fail'
    const rawConnectorRef = 'cliproxy-account-401'
    const connectorThrowDetail = `connector_prefirst_throw presentedKey=${baitPresentedKey} storedHash=${baitStoredHash} prompt=${baitPrompt} connectorRef=${rawConnectorRef} bearer=sk-live-bait`

    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        throw new Error(connectorThrowDetail)
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const authenticateInternalRequest = vi.fn(async () => Object.freeze({ ok: true as const, model: 'gpt-5.5' as const }))
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const gatewayResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: ' gpt-5.5 ',
        stream: true,
        messages: [{ role: 'user', content: baitPrompt }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: baitPresentedKey,
      storedHash: baitStoredHash,
      buyerApiKeyStatus: 'active',
    })

    expect(gatewayResult.ok).toBe(true)
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    if (!gatewayResult.ok) {
      throw new Error('expected valid internal authenticated gateway result')
    }

    const streamOutcome = await collectGatewayFrames(gatewayResult.stream).then(
      (events) => Object.freeze({ events, error: null as Error | null }),
      (error: unknown) => Object.freeze({ events: Object.freeze([]) as readonly InternalGatewayStreamFrame[], error: toError(error) }),
    )

    expect(streamOutcome.error).toBeNull()
    expect(streamOutcome.events).toEqual([{ type: 'error', errorCode: 'gateway_upstream_failed' }])

    const serializedStreamOutcome = JSON.stringify(streamOutcome)
    expect(serializedStreamOutcome).not.toContain('presentedKey')
    expect(serializedStreamOutcome).not.toContain('storedHash')
    expect(serializedStreamOutcome).not.toContain(baitPresentedKey)
    expect(serializedStreamOutcome).not.toContain(baitStoredHash)
    expect(serializedStreamOutcome).not.toContain(baitPrompt)
    expect(serializedStreamOutcome).not.toContain(rawConnectorRef)
    expect(serializedStreamOutcome).not.toContain('connector_prefirst_throw')
    expect(serializedStreamOutcome).not.toContain('bearer=')
    expect(serializedStreamOutcome).not.toContain('stack')
    expect(serializedStreamOutcome).not.toContain('cause')

    const gateway = await database.query<{ id: string; status: string }>('SELECT id, status FROM gateway_requests')
    expect(gateway.rows).toHaveLength(1)
    expect(gateway.rows[0]?.status).toBe('upstream_failed')

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'upstream_failed' }])

    const usage = await database.query<{ event_type: string; payload: unknown }>(`
SELECT event_type, payload
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    const usageEventTypes = usage.rows.map((row) => row.event_type)
    expect(usageEventTypes).toEqual(['request_started', 'routed', 'upstream_failed'])
    expect(usageEventTypes).not.toContain('first_token')
    expect(usageEventTypes).not.toContain('completed')
    expect(usageEventTypes).not.toContain('client_aborted')

    const serializedUsageRows = JSON.stringify(usage.rows)
    expect(serializedUsageRows).not.toContain('presentedKey')
    expect(serializedUsageRows).not.toContain('storedHash')
    expect(serializedUsageRows).not.toContain(baitPresentedKey)
    expect(serializedUsageRows).not.toContain(baitStoredHash)
    expect(serializedUsageRows).not.toContain(baitPrompt)
    expect(serializedUsageRows).not.toContain(rawConnectorRef)
    expect(serializedUsageRows).not.toContain('upstreamRequestId')
    expect(serializedUsageRows).not.toContain('sidecar')
    expect(serializedUsageRows).not.toContain('admin')
    expect(serializedUsageRows).not.toContain('bearer')
  })

  test('persists client_aborted after first safe frame when authenticated gateway consumer stops iteration early', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const baitPresentedKey = 'eak_test_presented_key_abort_bait'
    const baitStoredHash = 'stored_hash_abort_bait'
    const baitPrompt = 'prompt_leak_bait_abort'
    const baitConnectorRef = 'cliproxy-account-401'
    const baitUpstreamRequestId = 'upstream-440'

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:20.000Z', upstreamRequestId: baitUpstreamRequestId }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:20.001Z', delta: 'safe-first' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:20.002Z', delta: ' should-not-be-read' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:20.003Z',
          usage: Object.freeze({ inputTokens: 9, outputTokens: 10, billableUnits: 19 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:20.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const authenticateInternalRequest = vi.fn(async () => Object.freeze({ ok: true as const, model: 'gpt-5.5' as const }))
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const gatewayResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: ' gpt-5.5 ',
        stream: true,
        messages: [{ role: 'user', content: baitPrompt }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: baitPresentedKey,
      storedHash: baitStoredHash,
      buyerApiKeyStatus: 'active',
    })

    expect(gatewayResult.ok).toBe(true)
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    if (!gatewayResult.ok) {
      throw new Error('expected valid internal authenticated gateway result')
    }

    const iterator = gatewayResult.stream[Symbol.asyncIterator]()
    const firstFrame = await iterator.next()
    expect(firstFrame.done).toBe(false)
    expect(firstFrame.value).toEqual({ type: 'delta', delta: 'safe-first' })

    await iterator.return?.()
    await waitForClientAbortedPersistence(database)

    const serializedFirstFrame = JSON.stringify(firstFrame.value)
    expect(serializedFirstFrame).not.toContain('presentedKey')
    expect(serializedFirstFrame).not.toContain('storedHash')
    expect(serializedFirstFrame).not.toContain(baitPresentedKey)
    expect(serializedFirstFrame).not.toContain(baitStoredHash)
    expect(serializedFirstFrame).not.toContain(baitPrompt)
    expect(serializedFirstFrame).not.toContain(baitConnectorRef)
    expect(serializedFirstFrame).not.toContain(baitUpstreamRequestId)
    expect(serializedFirstFrame).not.toContain('upstreamRequestId')
    expect(serializedFirstFrame).not.toContain('bearer')
    expect(serializedFirstFrame).not.toContain('stack')
    expect(serializedFirstFrame).not.toContain('cause')

    const gatewayRows = await database.query<{ id: string; status: string }>('SELECT id, status FROM gateway_requests ORDER BY created_at, id')
    expect(gatewayRows.rows).toHaveLength(1)
    expect(gatewayRows.rows[0]?.status).toBe('client_aborted')

    const gatewayRequestId = gatewayRows.rows[0]?.id
    expect(gatewayRequestId).toBeTruthy()
    if (!gatewayRequestId) {
      throw new Error('expected gateway request id')
    }

    const routeAttempts = await repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
    expect(routeAttempts).toHaveLength(1)
    expect(routeAttempts.map((row) => row.status)).toEqual(['client_aborted'])

    const usageEvents = await repository.listUsageEventsByGatewayRequestId(gatewayRequestId)
    const usageEventTypes = usageEvents.map((row) => row.eventType)
    expect(usageEventTypes).toEqual(['request_started', 'routed', 'first_token', 'client_aborted'])
    expect(usageEventTypes).not.toContain('completed')
    expect(usageEventTypes).not.toContain('upstream_failed')

    const serializedTelemetry = JSON.stringify(Object.freeze({ routeAttempts, usageEvents }))
    expect(serializedTelemetry).not.toContain('presentedKey')
    expect(serializedTelemetry).not.toContain('storedHash')
    expect(serializedTelemetry).not.toContain(baitPresentedKey)
    expect(serializedTelemetry).not.toContain(baitStoredHash)
    expect(serializedTelemetry).not.toContain(baitPrompt)
    expect(serializedTelemetry).not.toContain(baitConnectorRef)
    expect(serializedTelemetry).not.toContain(baitUpstreamRequestId)
    expect(serializedTelemetry).not.toContain('upstreamRequestId')
    expect(serializedTelemetry).not.toContain('bearer')
    expect(serializedTelemetry).not.toContain('stack')
    expect(serializedTelemetry).not.toContain('cause')
  })

  test('returns internal auth rejected and persists no lifecycle rows when authenticated path auth rejects', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const repository = createSupplierRepository(database as DatabaseClient)
    const executeStreamingRequestSpy = vi.fn(async function* (): AsyncIterable<ConnectorStreamEvent> {
      yield Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.000Z' })
    })
    const streamingService = {
      executeStreamingRequest: executeStreamingRequestSpy,
    }
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const authenticateInternalRequest = vi.fn(async () => Object.freeze({ ok: false as const, errorCode: 'gateway_buyer_api_key_invalid' as const }))
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const rejectedResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: 'eak_test_presented_key',
      storedHash: 'stored_hash_not_used_by_stub',
      buyerApiKeyStatus: 'active',
    })

    expect(rejectedResult).toEqual({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(executeStreamingRequestSpy).not.toHaveBeenCalled()

    const serializedRejectedResult = JSON.stringify(rejectedResult)
    expect(serializedRejectedResult).not.toContain('presentedKey')
    expect(serializedRejectedResult).not.toContain('storedHash')
    expect(serializedRejectedResult).not.toContain('eak_test_presented_key')
    expect(serializedRejectedResult).not.toContain('stored_hash_not_used_by_stub')
    expect(serializedRejectedResult).not.toContain('gateway_buyer_api_key_invalid')

    const gatewayCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM gateway_requests')
    expect(gatewayCount.rows[0]?.count).toBe('0')

    const routeCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM route_attempts')
    expect(routeCount.rows[0]?.count).toBe('0')

    const usageCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM usage_events')
    expect(usageCount.rows[0]?.count).toBe('0')
  })

  test('returns internal auth rejected without leaking sensitive auth throw details and persists no lifecycle rows', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const repository = createSupplierRepository(database as DatabaseClient)
    const executeStreamingRequestSpy = vi.fn(async function* (): AsyncIterable<ConnectorStreamEvent> {
      yield Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.000Z' })
    })
    const streamingService = {
      executeStreamingRequest: executeStreamingRequestSpy,
    }
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const baitPresentedKey = 'eak_test_presented_key_throw_bait'
    const baitStoredHash = 'stored_hash_throw_bait'
    const rawInternalAuthDetail = 'raw_internal_auth_error_detail=forbidden'
    const thrownMessage = `internal auth throw with presentedKey=${baitPresentedKey} storedHash=${baitStoredHash} ${rawInternalAuthDetail}`
    const authenticateInternalRequest = vi.fn(async () => {
      throw new Error(thrownMessage)
    })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService, authenticateInternalRequest })

    const rejectedResult = await gatewayService.handleInternalAuthenticatedRequest({
      rawBody: {
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      presentedKey: baitPresentedKey,
      storedHash: baitStoredHash,
      buyerApiKeyStatus: 'active',
    })

    expect(rejectedResult).toEqual({ ok: false, errorCode: 'gateway_internal_auth_rejected' })
    expect(authenticateInternalRequest).toHaveBeenCalledTimes(1)
    expect(executeStreamingRequestSpy).not.toHaveBeenCalled()

    const serializedRejectedResult = JSON.stringify(rejectedResult)
    expect(serializedRejectedResult).not.toContain('presentedKey')
    expect(serializedRejectedResult).not.toContain('storedHash')
    expect(serializedRejectedResult).not.toContain(baitPresentedKey)
    expect(serializedRejectedResult).not.toContain(baitStoredHash)
    expect(serializedRejectedResult).not.toContain(thrownMessage)
    expect(serializedRejectedResult).not.toContain(rawInternalAuthDetail)

    const gatewayCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM gateway_requests')
    expect(gatewayCount.rows[0]?.count).toBe('0')

    const routeCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM route_attempts')
    expect(routeCount.rows[0]?.count).toBe('0')

    const usageCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM usage_events')
    expect(usageCount.rows[0]?.count).toBe('0')
  })

  test('does not persist lifecycle rows when model is blank', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector()
    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const invalidResult = gatewayService.handleInternalRequest({
      rawBody: {
        model: '   ',
        messages: [{ role: 'user', content: 'hello' }],
      },
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
    })

    expect(invalidResult).toEqual({ ok: false, errorCode: 'gateway_chat_completions_model_blank' })

    const gatewayCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM gateway_requests')
    expect(gatewayCount.rows[0]?.count).toBe('0')

    const routeCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM route_attempts')
    expect(routeCount.rows[0]?.count).toBe('0')

    const usageCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM usage_events')
    expect(usageCount.rows[0]?.count).toBe('0')
  })

  test('does not persist lifecycle rows when gateway request is invalid', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector()
    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })
    const gatewayService = createGatewayChatCompletionsService({ lifecycleService })

    const invalidResult = gatewayService.handleInternalRequest({
      rawBody: null,
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
    })

    expect(invalidResult).toEqual({ ok: false, errorCode: 'gateway_chat_completions_body_not_object' })

    const gatewayCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM gateway_requests')
    expect(gatewayCount.rows[0]?.count).toBe('0')

    const routeCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM route_attempts')
    expect(routeCount.rows[0]?.count).toBe('0')

    const usageCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM usage_events')
    expect(usageCount.rows[0]?.count).toBe('0')
  })

  test('persists successful lifecycle for internal streamed request', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-401' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'a' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.002Z', delta: 'b' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:00.003Z',
          usage: Object.freeze({ inputTokens: 1, outputTokens: 2, billableUnits: 3 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.004Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'chunk', 'usage_received', 'completed'])

    const gateway = await database.query<{ status: string; upstream_request_id: string | null; supplier_payout_state: string }>(
      'SELECT status, upstream_request_id, supplier_payout_state FROM gateway_requests',
    )
    expect(gateway.rows).toEqual([{ status: 'completed', upstream_request_id: 'upstream-401', supplier_payout_state: 'pending' }])

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'completed' }])

    const usage = await database.query<{ event_type: string; payload: unknown }>(`
SELECT event_type, payload
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'usage_received', 'completed'])

    const routedUsageEvent = usage.rows.find((row) => row.event_type === 'routed')
    expect(routedUsageEvent?.payload).toEqual({
      attemptNumber: 1,
      routeReason: 'initial_attempt',
      retryEligible: true,
    })
  })

  test('persists null gateway upstream_request_id when first token request id is sanitized', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:50.000Z', upstreamRequestId: 'bad request id with spaces' }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:50.001Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    const gateway = await database.query<{ upstream_request_id: string | null }>('SELECT upstream_request_id FROM gateway_requests')
    expect(gateway.rows).toEqual([{ upstream_request_id: null }])

    const usage = await database.query<{ payload: unknown }>("SELECT payload FROM usage_events WHERE event_type = 'first_token'")
    expect(usage.rows).toEqual([{ payload: { upstreamRequestId: '[redacted]' } }])
  })

  test('keeps lifecycle non-completed when billing callback fails after usage', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:40.000Z', upstreamRequestId: 'upstream-501' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:40.001Z', delta: 'bill' }),
        Object.freeze({
          type: 'usage_received' as const,
          occurredAt: '2026-04-27T00:00:40.002Z',
          usage: Object.freeze({ inputTokens: 100, outputTokens: 200, billableUnits: 300 }),
        }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:40.003Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({
      repository,
      streamingService,
      onBillingRequired: async () => {
        throw new Error('buyer_insufficient_balance')
      },
    })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'usage_received', 'upstream_failed'])

    const gateway = await database.query<{ status: string; completed_at: Date | string | null; failed_at: Date | string | null }>(
      'SELECT status, completed_at, failed_at FROM gateway_requests',
    )
    expect(gateway.rows).toHaveLength(1)
    expect(gateway.rows[0]?.status).toBe('upstream_failed')
    expect(gateway.rows[0]?.completed_at).toBeNull()
    expect(gateway.rows[0]?.failed_at).not.toBeNull()

    const route = await database.query<{ status: string; completed_at: Date | string | null; failed_at: Date | string | null }>(
      'SELECT status, completed_at, failed_at FROM route_attempts',
    )
    expect(route.rows).toHaveLength(1)
    expect(route.rows[0]?.status).toBe('upstream_failed')
    expect(route.rows[0]?.completed_at).toBeNull()
    expect(route.rows[0]?.failed_at).not.toBeNull()
  })

  test('keeps completed terminal state when iterator throws on pull after completed', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        yield Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:25.000Z', upstreamRequestId: 'upstream-498' })
        yield Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:25.001Z' })
        throw new Error('late_pull_failure_after_completed')
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'completed'])

    const gateway = await database.query<{ status: string }>('SELECT status FROM gateway_requests')
    expect(gateway.rows).toEqual([{ status: 'completed' }])

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'completed' }])

    const usage = await database.query<{ event_type: string }>(`
SELECT event_type
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'completed'])
    expect(usage.rows.map((row) => row.event_type)).not.toContain('upstream_failed')
  })

  test('terminal-first-wins when malformed stream emits upstream_failed after completed', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:30.000Z', upstreamRequestId: 'upstream-499' }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:30.001Z' }),
        Object.freeze({
          type: 'upstream_failed' as const,
          occurredAt: '2026-04-27T00:00:30.002Z',
          retryable: false,
          afterFirstToken: true,
          failureCode: 'malformed_late_failure',
          safeMessage: 'late failure should be ignored',
        }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'completed'])

    const gateway = await database.query<{ status: string }>('SELECT status FROM gateway_requests')
    expect(gateway.rows).toEqual([{ status: 'completed' }])

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'completed' }])

    const usage = await database.query<{ event_type: string }>(`
SELECT event_type
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'completed'])
    expect(usage.rows.map((row) => row.event_type)).not.toContain('upstream_failed')
  })

  test('persists upstream failure lifecycle without completed event', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-402' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'x' }),
        Object.freeze({
          type: 'upstream_failed' as const,
          occurredAt: '2026-04-27T00:00:00.002Z',
          retryable: true,
          afterFirstToken: true,
          failureCode: 'upstream_timeout',
          safeMessage: 'timeout',
        }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'upstream_failed'])

    const usage = await database.query<{ event_type: string; payload: unknown }>(`
SELECT event_type, payload
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'upstream_failed'])

    const upstreamFailedUsageEvent = usage.rows.find((row) => row.event_type === 'upstream_failed')
    expect(upstreamFailedUsageEvent?.payload).toEqual({
      attemptNumber: 1,
      routeReason: 'initial_attempt',
      retryEligible: false,
      retryable: true,
      afterFirstToken: true,
      failureCode: 'upstream_timeout',
      safeMessage: 'timeout',
    })

    const completed = await database.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM usage_events WHERE event_type = 'completed'")
    expect(completed.rows[0]?.count).toBe('0')
  })

  test('persists client_aborted terminal state when consumer stops early', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const connector = createMockSupplierConnector({
      streamEvents: Object.freeze([
        Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-403' }),
        Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'x' }),
        Object.freeze({ type: 'completed' as const, occurredAt: '2026-04-27T00:00:00.002Z' }),
      ]),
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const streamingService = createSupplierStreamingService({ repository, connector })
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    for await (const event of lifecycleService.executeInternalStreamingRequest({
      supplierUserId: '10000000-0000-0000-0000-000000000401',
      supplierAccountId: '20000000-0000-0000-0000-000000000401',
      authId: 'cliproxy-account-401',
      executionSessionId: 'execution-session-410',
      model: 'gpt-5.5',
      messages: Object.freeze([{ role: 'user', content: 'hello' }]),
    })) {
      expect(event.type).toBe('first_token')
      break
    }

    const gateway = await database.query<{ status: string }>('SELECT status FROM gateway_requests')
    expect(gateway.rows).toEqual([{ status: 'client_aborted' }])

    const route = await database.query<{ status: string }>('SELECT status FROM route_attempts')
    expect(route.rows).toEqual([{ status: 'client_aborted' }])

    const usage = await database.query<{ event_type: string }>(`
SELECT event_type
FROM usage_events
ORDER BY
  created_at,
  CASE event_type
    WHEN 'request_started' THEN 1
    WHEN 'routed' THEN 2
    WHEN 'first_token' THEN 3
    WHEN 'usage_received' THEN 4
    WHEN 'completed' THEN 5
    WHEN 'upstream_failed' THEN 6
    WHEN 'client_aborted' THEN 7
    ELSE 999
  END,
  id
`)
    expect(usage.rows.map((row) => row.event_type)).toEqual(['request_started', 'routed', 'first_token', 'client_aborted'])
  })

  test('does not persist client_aborted when stream ends naturally without terminal event', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        yield Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-404' })
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const lifecycleService = createSupplierGatewayLifecycleService({ repository, streamingService })

    const events = await collectEvents(
      lifecycleService.executeInternalStreamingRequest({
        supplierUserId: '10000000-0000-0000-0000-000000000401',
        supplierAccountId: '20000000-0000-0000-0000-000000000401',
        authId: 'cliproxy-account-401',
        executionSessionId: 'execution-session-410',
        model: 'gpt-5.5',
        messages: Object.freeze([{ role: 'user', content: 'hello' }]),
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token'])

    const aborted = await database.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM usage_events WHERE event_type = 'client_aborted'")
    expect(aborted.rows[0]?.count).toBe('0')
  })

  test('does not leak repository errors when client_aborted persistence fails during iterator close', async () => {
    const database = await createMigratedDatabase()
    await seedSupplierAccount(database)

    const streamingService = Object.freeze({
      executeStreamingRequest: async function* (): AsyncIterable<ConnectorStreamEvent> {
        yield Object.freeze({ type: 'first_token' as const, occurredAt: '2026-04-27T00:00:00.000Z', upstreamRequestId: 'upstream-405' })
        yield Object.freeze({ type: 'chunk' as const, occurredAt: '2026-04-27T00:00:00.001Z', delta: 'x' })
      },
    })

    const repository = createSupplierRepository(database as DatabaseClient)
    const repositoryWithAbortFailure = Object.freeze({
      ...repository,
      abortRouteAttempt: async () => {
        throw new Error('raw_db_internal: abort route')
      },
      abortGatewayRequest: async () => {
        throw new Error('raw_db_internal: abort gateway')
      },
    })

    const stderrMessages: string[] = []
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
      const message = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      if (message.includes('supplier_gateway_client_aborted_persistence_failed')) {
        stderrMessages.push(message)
      }
      return true
    })

    const lifecycleService = createSupplierGatewayLifecycleService({ repository: repositoryWithAbortFailure, streamingService })

    const closeResult = await (async () => {
      try {
        let seen = 0
        for await (const event of lifecycleService.executeInternalStreamingRequest({
          supplierUserId: '10000000-0000-0000-0000-000000000401',
          supplierAccountId: '20000000-0000-0000-0000-000000000401',
          authId: 'cliproxy-account-401',
          executionSessionId: 'execution-session-410',
          model: 'gpt-5.5',
          messages: Object.freeze([{ role: 'user', content: 'hello' }]),
        })) {
          void event
          seen += 1
          break
        }
        return Object.freeze({ seen, error: null as Error | null })
      } catch (error: unknown) {
        return Object.freeze({ seen: 0, error: toError(error) })
      } finally {
        stderrWriteSpy.mockRestore()
      }
    })()

    expect(closeResult.seen).toBe(1)
    expect(closeResult.error).toBeNull()
    expect(stderrMessages.join('')).toContain('supplier_gateway_client_aborted_persistence_failed')
  })
})
