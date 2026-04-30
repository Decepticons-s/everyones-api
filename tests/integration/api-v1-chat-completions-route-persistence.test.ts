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

type OpenAiChatCompletionSuccessBody = Readonly<{
  id: string
  object: 'chat.completion'
  created: number
  model: string
  choices: ReadonlyArray<{
    index: number
    message: {
      role: 'assistant'
      content: string
    }
    finish_reason: 'stop'
  }>
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}>

const VALID_CONTENT_LENGTH = '1048576'

function asDatabaseClient(database: PGlite): DatabaseClient {
  return database as DatabaseClient
}

function isOpenAiChatCompletionSuccessBody(value: unknown): value is OpenAiChatCompletionSuccessBody {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as {
    id?: unknown
    object?: unknown
    created?: unknown
    model?: unknown
    choices?: unknown
    usage?: {
      prompt_tokens?: unknown
      completion_tokens?: unknown
      total_tokens?: unknown
    }
  }

  const choice = Array.isArray(candidate.choices) ? candidate.choices[0] : null
  const choiceShape = typeof choice === 'object' && choice !== null
    ? (choice as {
        index?: unknown
        message?: { role?: unknown; content?: unknown } | unknown
        finish_reason?: unknown
      })
    : null

  const message = choiceShape && typeof choiceShape.message === 'object' && choiceShape.message !== null
    ? choiceShape.message as { role?: unknown; content?: unknown }
    : null

  return (
    typeof candidate.id === 'string' &&
    candidate.object === 'chat.completion' &&
    typeof candidate.created === 'number' &&
    Number.isFinite(candidate.created) &&
    typeof candidate.model === 'string' &&
    Array.isArray(candidate.choices) &&
    candidate.choices.length === 1 &&
    choiceShape !== null &&
    choiceShape.index === 0 &&
    message !== null &&
    message.role === 'assistant' &&
    typeof message.content === 'string' &&
    choiceShape.finish_reason === 'stop' &&
    typeof candidate.usage === 'object' &&
    candidate.usage !== null &&
    typeof candidate.usage.prompt_tokens === 'number' &&
    Number.isFinite(candidate.usage.prompt_tokens) &&
    typeof candidate.usage.completion_tokens === 'number' &&
    Number.isFinite(candidate.usage.completion_tokens) &&
    typeof candidate.usage.total_tokens === 'number' &&
    Number.isFinite(candidate.usage.total_tokens)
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

async function seedActiveQuotaPolicy(database: PGlite, input: { id: string; supplierAccountId: string; modelAllowlist: readonly string[]; sellablePercentage?: number }): Promise<void> {
  const sellablePercentage = input.sellablePercentage ?? 50
  await database.query(
    `
INSERT INTO supplier_quota_policies (
  id,
  supplier_account_id,
  policy_version,
  sellable_percentage,
  period_type,
  model_allowlist,
  status,
  activated_at
)
VALUES ($1, $2, 1, $3, 'monthly', $4::jsonb, 'active', NOW())
`,
    [input.id, input.supplierAccountId, sellablePercentage, JSON.stringify(input.modelAllowlist)],
  )
}

async function seedSupplierAccountWithHealth(
  database: PGlite,
  input: {
    supplierUserId: string
    supplierEmail: string
    supplierDisplayName: string
    connectorSessionId: string
    supplierAccountId: string
    connectorSessionRef: string
    connectorAccountRef: string
    encryptedCredentialRef: string
    healthState: 'healthy' | 'degraded'
  },
): Promise<void> {
  await database.query('INSERT INTO users (id, email, display_name, status) VALUES ($1, $2, $3, $4)', [
    input.supplierUserId,
    input.supplierEmail,
    input.supplierDisplayName,
    'active',
  ])
  await database.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [
    input.supplierUserId,
    '00000000-0000-0000-0000-000000000002',
  ])
  await database.query(
    `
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
VALUES ($1, $2, 'openai', 'mock', $3, 'https://localhost:3010/mock/cliproxy/connect/openai', 'pending', '2099-01-01T00:00:00.000Z')
`,
    [input.connectorSessionId, input.supplierUserId, input.connectorSessionRef],
  )
  await database.query(
    `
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
VALUES ($1, $2, $3, 'openai', $4, 'cliproxy_sidecar', $5, $6, 'active', $7)
`,
    [
      input.supplierAccountId,
      input.connectorSessionId,
      input.supplierUserId,
      input.supplierDisplayName,
      input.connectorAccountRef,
      input.encryptedCredentialRef,
      input.healthState,
    ],
  )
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
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'public lifecycle harness' }]),
          }),
        ),
      })

      const response = await POST(request)
      const responseBody: unknown = await response.json()

      expect(response.status).toBe(200)
      expect(isOpenAiChatCompletionSuccessBody(responseBody)).toBe(true)
      if (!isOpenAiChatCompletionSuccessBody(responseBody)) {
        throw new Error('expected_chat_completion_success_body')
      }

      expect(responseBody.choices[0]?.message.role).toBe('assistant')
      expect(typeof responseBody.choices[0]?.message.content).toBe('string')
      expect(responseBody.choices[0]?.finish_reason).toBe('stop')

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

  test('uses default db-backed supplier resolver when no resolver is injected', async () => {
    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const buyerKey = await seedBuyer(database)
      await seedSupplierAccount(database)
      await seedActiveQuotaPolicy(database, {
        id: '30000000-0000-0000-0000-000000000502',
        supplierAccountId: '20000000-0000-0000-0000-000000000502',
        modelAllowlist: Object.freeze(['gpt-5.5']),
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'default resolver path' }]),
          }),
        ),
      })

      const response = await POST(request)
      const responseBody: unknown = await response.json()

      expect(response.status).toBe(200)
      expect(isOpenAiChatCompletionSuccessBody(responseBody)).toBe(true)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('fails closed with 503 when default resolver finds no routable supplier account', async () => {
    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const buyerKey = await seedBuyer(database)

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'no supplier account available' }]),
          }),
        ),
      })

      const response = await POST(request)
      const responseBody = await response.json()

      expect(response.status).toBe(503)
      expect(responseBody).toEqual(
        Object.freeze({
          success: false,
          data: null,
          error: 'upstream_unavailable',
        }),
      )
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('default resolver prefers healthy account over older degraded candidate when both are explicitly opted in', async () => {
    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const buyerKey = await seedBuyer(database)

      await seedSupplierAccountWithHealth(database, {
        supplierUserId: '10000000-0000-0000-0000-000000000511',
        supplierEmail: 'supplier-degraded@example.com',
        supplierDisplayName: 'Supplier Degraded',
        connectorSessionId: '40000000-0000-0000-0000-000000000511',
        supplierAccountId: '20000000-0000-0000-0000-000000000511',
        connectorSessionRef: 'mock-session-511',
        connectorAccountRef: 'cliproxy-account-511',
        encryptedCredentialRef: 'kms://supplier-account-511',
        healthState: 'degraded',
      })
      await seedActiveQuotaPolicy(database, {
        id: '30000000-0000-0000-0000-000000000511',
        supplierAccountId: '20000000-0000-0000-0000-000000000511',
        modelAllowlist: Object.freeze(['gpt-5.5']),
      })

      await seedSupplierAccountWithHealth(database, {
        supplierUserId: '10000000-0000-0000-0000-000000000512',
        supplierEmail: 'supplier-healthy@example.com',
        supplierDisplayName: 'Supplier Healthy',
        connectorSessionId: '40000000-0000-0000-0000-000000000512',
        supplierAccountId: '20000000-0000-0000-0000-000000000512',
        connectorSessionRef: 'mock-session-512',
        connectorAccountRef: 'cliproxy-account-512',
        encryptedCredentialRef: 'kms://supplier-account-512',
        healthState: 'healthy',
      })
      await seedActiveQuotaPolicy(database, {
        id: '30000000-0000-0000-0000-000000000512',
        supplierAccountId: '20000000-0000-0000-0000-000000000512',
        modelAllowlist: Object.freeze(['gpt-5.5']),
      })

      const request = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'prefer healthy route' }]),
          }),
        ),
      })

      const response = await POST(request)
      expect(response.status).toBe(200)

      const gatewayRows = await database.query<GatewayRequestRow>(`
SELECT id, supplier_user_id, supplier_account_id, model, status
FROM gateway_requests
ORDER BY created_at, id
`)
      expect(gatewayRows.rows).toHaveLength(1)
      expect(gatewayRows.rows[0]?.supplier_user_id).toBe('10000000-0000-0000-0000-000000000512')
      expect(gatewayRows.rows[0]?.supplier_account_id).toBe('20000000-0000-0000-0000-000000000512')
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('default resolver requires active sellable policy allowlisting requested model and fails closed otherwise', async () => {
    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const buyerKey = await seedBuyer(database)
      await seedSupplierAccount(database)

      await seedActiveQuotaPolicy(database, {
        id: '30000000-0000-0000-0000-000000000521',
        supplierAccountId: '20000000-0000-0000-0000-000000000502',
        modelAllowlist: Object.freeze(['gpt-4.1']),
      })

      const deniedRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'allowlist gate should deny' }]),
          }),
        ),
      })

      const deniedResponse = await POST(deniedRequest)
      expect(deniedResponse.status).toBe(503)

      await database.query("UPDATE supplier_quota_policies SET sellable_percentage = 0 WHERE id = '30000000-0000-0000-0000-000000000521'")

      await database.query("UPDATE supplier_quota_policies SET model_allowlist = '[\"gpt-5.5\"]'::jsonb, sellable_percentage = 0 WHERE id = '30000000-0000-0000-0000-000000000521'")

      const zeroSellableRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'sellable percentage gate should deny' }]),
          }),
        ),
      })

      const zeroSellableResponse = await POST(zeroSellableRequest)
      expect(zeroSellableResponse.status).toBe(503)

      await database.query("UPDATE supplier_quota_policies SET sellable_percentage = 50, model_allowlist = '[\"gpt-5.5\"]'::jsonb WHERE id = '30000000-0000-0000-0000-000000000521'")

      const allowedRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${buyerKey.plaintextKey}`,
          'content-type': 'application/json',
          'content-length': VALID_CONTENT_LENGTH,
        },
        body: JSON.stringify(
          Object.freeze({
            model: 'gpt-5.5',
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'allowlist gate should allow' }]),
          }),
        ),
      })

      const allowedResponse = await POST(allowedRequest)
      expect(allowedResponse.status).toBe(200)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })
})
