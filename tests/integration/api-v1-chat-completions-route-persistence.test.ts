import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

type PoolShape = Readonly<{ end: () => Promise<void> }>

type GatewayRequestRow = Readonly<{
  id: string
  supplier_user_id: string
  supplier_account_id: string
  model: string
  status: string
}>

type ChatCompletionSuccessFrame = Readonly<{ type: string }>

type ChatCompletionSuccessBody = Readonly<{
  success: true
  error: null
  data: Readonly<{
    frames: ReadonlyArray<ChatCompletionSuccessFrame>
  }>
}>

function asDatabaseClient(database: PGlite): DatabaseClient {
  return database as DatabaseClient
}

function isChatCompletionSuccessBody(value: unknown): value is ChatCompletionSuccessBody {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as {
    success?: unknown
    error?: unknown
    data?: { frames?: unknown } | null
  }

  return (
    candidate.success === true &&
    candidate.error === null &&
    typeof candidate.data === 'object' &&
    candidate.data !== null &&
    Array.isArray(candidate.data.frames) &&
    candidate.data.frames.every(
      (frame) =>
        typeof frame === 'object' &&
        frame !== null &&
        'type' in frame &&
        typeof (frame as { type: unknown }).type === 'string',
    )
  )
}

async function closeDatabaseIfSupported(database: PGlite): Promise<void> {
  const maybeClosable = database as unknown as {
    close?: () => Promise<void>
    dispose?: () => Promise<void>
  }

  if (typeof maybeClosable.close === 'function') {
    await maybeClosable.close()
    return
  }

  if (typeof maybeClosable.dispose === 'function') {
    await maybeClosable.dispose()
  }
}

const mocks = vi.hoisted(() => {
  const poolEnd = vi.fn(async () => undefined)

  return {
    loadConfig: vi.fn(() =>
      Object.freeze({
        databaseUrl: 'postgres://ignored-in-test',
        redisUrl: 'redis://ignored-in-test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'test',
        cliproxySidecar: null,
      }),
    ),
    createDatabasePool: vi.fn<() => PoolShape>(() => Object.freeze({ end: poolEnd })),
    withDatabaseClient: vi.fn(),
    poolEnd,
    state: {
      database: null as PGlite | null,
    },
  }
})

vi.mock('@/config/env', () => ({
  loadConfig: mocks.loadConfig,
}))

vi.mock('@/modules/database/postgres', () => ({
  createDatabasePool: mocks.createDatabasePool,
  withDatabaseClient: mocks.withDatabaseClient,
}))

import {
  POST,
  resetV1ChatCompletionsRouteStateForTests,
  setV1ChatCompletionsSupplierRouteResolverForTests,
} from '../../app/api/v1/chat/completions/route'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(asDatabaseClient(database))
  return database
}

async function seedBuyer(database: PGlite): Promise<{ plaintextKey: string; hash: string }> {
  await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000501', 'buyer-route@example.com', 'Buyer Route', 'active')
`)
  await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000001')
`)

  const material = await createBuyerApiKeyMaterial()
  const repository = createBuyerApiKeyRepository(asDatabaseClient(database))
  await repository.createBuyerApiKey(
    Object.freeze({
      id: '30000000-0000-0000-0000-000000000501',
      buyerUserId: '10000000-0000-0000-0000-000000000501',
      keyPrefix: material.prefix,
      keyHash: material.hash,
      status: 'active',
      name: 'route persistence key',
    }),
  )

  return Object.freeze({ plaintextKey: material.plaintextKey, hash: material.hash })
}

async function seedSupplierAccount(database: PGlite): Promise<void> {
  await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES ('10000000-0000-0000-0000-000000000502', 'supplier-route@example.com', 'Supplier Route', 'active')
`)
  await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES ('10000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-000000000002')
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
  '40000000-0000-0000-0000-000000000502',
  '10000000-0000-0000-0000-000000000502',
  'openai',
  'mock',
  'mock-session-502',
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
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000502',
  '40000000-0000-0000-0000-000000000502',
  '10000000-0000-0000-0000-000000000502',
  'openai',
  'Supplier Route Account',
  'cliproxy_sidecar',
  'cliproxy-account-502',
  'kms://supplier-account-502',
  'active',
  'healthy'
)
`)
}

describe('api v1 chat completions route persistence harness', () => {
  beforeEach(() => {
    mocks.poolEnd.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.state.database = null
    resetV1ChatCompletionsRouteStateForTests()

    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      const database = mocks.state.database
      if (!database) {
        throw new Error('missing_test_database')
      }
      return await callback(asDatabaseClient(database))
    })
  })

  test('persists lifecycle rows through public POST route with real db-backed services', async () => {
    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const buyerKey = await seedBuyer(database)
      await seedSupplierAccount(database)

      setV1ChatCompletionsSupplierRouteResolverForTests(async () =>
        Object.freeze({
          supplierUserId: '10000000-0000-0000-0000-000000000502',
          supplierAccountId: '20000000-0000-0000-0000-000000000502',
        }),
      )

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: true,
            messages: Object.freeze([{ role: 'user', content: 'public lifecycle harness' }]),
          }),
        ),
      })

      const response = await POST(request)
      const responseBody: unknown = await response.json()

      expect(response.status).toBe(200)
      expect(isChatCompletionSuccessBody(responseBody)).toBe(true)
      if (!isChatCompletionSuccessBody(responseBody)) {
        throw new Error('expected_chat_completion_success_body')
      }

      expect(responseBody.data.frames.some((frame) => frame.type === 'done')).toBe(true)

      const serializedBody = JSON.stringify(responseBody)
      expect(serializedBody).not.toContain(buyerKey.plaintextKey)
      expect(serializedBody).not.toContain(buyerKey.hash)
      expect(serializedBody).not.toContain('kms://supplier-account-502')
      expect(serializedBody).not.toContain('upstreamRequestId')
      expect(serializedBody).not.toContain('upstream_request_id')
      expect(serializedBody).not.toContain('upstream-request-id')
      expect(serializedBody).not.toContain('mock-upstream-request-id-502')

      const gatewayRows = await database.query<GatewayRequestRow>(`
SELECT id, supplier_user_id, supplier_account_id, model, status
FROM gateway_requests
ORDER BY created_at, id
`)

      expect(gatewayRows.rows).toHaveLength(1)
      expect(gatewayRows.rows[0]).toEqual(
        Object.freeze({
          id: expect.any(String),
          supplier_user_id: '10000000-0000-0000-0000-000000000502',
          supplier_account_id: '20000000-0000-0000-0000-000000000502',
          model: 'gpt-5.5',
          status: 'completed',
        }),
      )

      const gatewayRequestId = gatewayRows.rows[0]?.id
      expect(gatewayRequestId).toBeTruthy()
      if (!gatewayRequestId) {
        throw new Error('expected_gateway_request_id')
      }

      const supplierRepository = createSupplierRepository(asDatabaseClient(database))
      const routeAttempts = await supplierRepository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)
      expect(routeAttempts).toHaveLength(1)
      expect(routeAttempts[0]?.status).toBe('completed')
      expect(routeAttempts[0]?.connectorType).toBe('cliproxy_sidecar')

      const usageEvents = await supplierRepository.listUsageEventsByGatewayRequestId(gatewayRequestId)
      const usageEventTypes = usageEvents.map((event) => event.eventType)
      expect(usageEventTypes).toEqual(['request_started', 'routed', 'first_token', 'completed'])
      expect(usageEventTypes).not.toContain('upstream_failed')
      expect(usageEventTypes).not.toContain('client_aborted')

      expect(mocks.poolEnd).toHaveBeenCalledTimes(1)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })
})
