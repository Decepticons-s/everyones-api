import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { applyMigrations } from '@/modules/database/migration-runner'
import { bootstrapDevBuyerHarness } from '@/modules/auth/dev-buyer-bootstrap-service'
import type { DatabaseClient } from '@/modules/database/postgres'

import { createSidecarFixtureServer, type SidecarFixtureServer } from './helpers/sidecar-fixture-server'

type SidecarConfig = Readonly<{
  baseUrl: string
  timeoutMs: number
  authorizationUrlAllowlist: readonly Readonly<{
    protocol: 'http:'
    hostname: '127.0.0.1'
    port: string
    pathPrefix: '/oauth'
  }>[]
}>

type PoolShape = Readonly<{ end: () => Promise<void> }>

type QueryableClient = Readonly<{
  query: PGlite['query']
}>

type BootstrapSuccessBody = Readonly<{
  buyerApiKey: string
  model: string
}>

const SEEDED_BUYER_USER_ID = '10000000-0000-0000-0000-000000000701'
const SEEDED_SUPPLIER_ACCOUNT_ID = '20000000-0000-0000-0000-000000000702'
const JSON_CHAT_CONTENT_LENGTH_HEADER_VALUE = '1048576'

type SupplierAccountSeedRow = Readonly<{
  connector_account_ref: string
  encrypted_credential_ref: string
}>

type SupplierQuotaSeedRow = Readonly<{
  model_allowlist: readonly string[]
}>

type StreamChunk = Readonly<{
  object: 'chat.completion.chunk'
  id: string
  created: number
  model: string
  choices: readonly [
    Readonly<{
      index: 0
      delta: Readonly<Record<string, unknown>>
      finish_reason: null | 'stop'
    }>,
  ]
}>

type NonStreamChatCompletionBody = Readonly<{
  choices: readonly [
    Readonly<{
      message: Readonly<{
        content: string
      }>
    }>,
  ]
}>

function asDatabaseClient(database: PGlite): DatabaseClient {
  const queryableClient: QueryableClient = Object.freeze({
    query: database.query.bind(database),
  })

  return queryableClient as DatabaseClient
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
    sidecarConfig: null as SidecarConfig | null,
    loadConfig: vi.fn(() =>
      Object.freeze({
        databaseUrl: 'postgres://ignored-in-test',
        redisUrl: 'redis://ignored-in-test',
        authSessionSecret: 'a'.repeat(32),
        nodeEnv: 'test',
        cliproxySidecar: mocks.sidecarConfig,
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

import { POST as POST_DEV_BUYER_BOOTSTRAP } from '../../app/api/auth/dev-buyer-bootstrap/route'
import { POST as POST_V1_CHAT_COMPLETIONS } from '../../app/api/v1/chat/completions/route'
import { GET as GET_V1_MODELS, resetApiV1ModelsRouteRateLimiterForTests } from '../../app/api/v1/models/route'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(asDatabaseClient(database))
  return database
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBootstrapSuccessBody(value: unknown): value is BootstrapSuccessBody {
  if (!isPlainObject(value)) {
    return false
  }

  const keys = Object.keys(value).sort()
  return (
    keys.length === 2
    && keys[0] === 'buyerApiKey'
    && keys[1] === 'model'
    && typeof value.buyerApiKey === 'string'
    && value.buyerApiKey.startsWith('eak_')
    && typeof value.model === 'string'
  )
}

function isStreamChunk(value: unknown): value is StreamChunk {
  if (!isPlainObject(value) || value.object !== 'chat.completion.chunk') {
    return false
  }

  if (typeof value.id !== 'string' || typeof value.created !== 'number' || typeof value.model !== 'string') {
    return false
  }

  if (!Array.isArray(value.choices) || value.choices.length !== 1) {
    return false
  }

  const choice = value.choices[0]
  if (!isPlainObject(choice) || choice.index !== 0) {
    return false
  }

  if (choice.finish_reason !== null && choice.finish_reason !== 'stop') {
    return false
  }

  if (!isPlainObject(choice.delta)) {
    return false
  }

  const role = choice.delta.role
  if (role !== undefined && typeof role !== 'string') {
    return false
  }

  const content = choice.delta.content
  if (content !== undefined && typeof content !== 'string') {
    return false
  }

  return true
}

function isNonStreamChatCompletionBody(value: unknown): value is NonStreamChatCompletionBody {
  if (!isPlainObject(value) || !Array.isArray(value.choices) || value.choices.length !== 1) {
    return false
  }

  const choice = value.choices[0]
  if (!isPlainObject(choice) || !isPlainObject(choice.message)) {
    return false
  }

  return typeof choice.message.content === 'string'
}

describe('api auth dev buyer bootstrap', () => {
  let sidecarFixture: SidecarFixtureServer | null = null

  beforeEach(() => {
    resetApiV1ModelsRouteRateLimiterForTests()
    mocks.poolEnd.mockClear()
    mocks.createDatabasePool.mockClear()
    mocks.withDatabaseClient.mockReset()
    mocks.state.database = null
    mocks.sidecarConfig = null

    mocks.withDatabaseClient.mockImplementation(async (_pool: unknown, callback: (client: DatabaseClient) => Promise<unknown>) => {
      const database = mocks.state.database
      if (!database) {
        throw new Error('missing_test_database')
      }
      return await callback(asDatabaseClient(database))
    })
  })

  afterEach(async () => {
    vi.unstubAllEnvs()

    if (sidecarFixture !== null) {
      await sidecarFixture.stop()
      sidecarFixture = null
    }
  })

  test('is disabled outside development and test', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')

    const request = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
      method: 'POST',
    })

    const response = await POST_DEV_BUYER_BOOTSTRAP(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  test('is disabled when explicit bootstrap gate is not enabled', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'false')

    const request = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
      method: 'POST',
    })

    const response = await POST_DEV_BUYER_BOOTSTRAP(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  test('requires matching bootstrap token when configured', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'expected-token')

    const request = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
      method: 'POST',
      headers: {
        'x-dev-buyer-bootstrap-token': 'wrong-token',
      },
    })

    const response = await POST_DEV_BUYER_BOOTSTRAP(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store, max-age=0')
    expect(response.headers.get('pragma')).toBe('no-cache')
    expect(body).toEqual({ error: 'not_found' })
  })

  test('returns not found when bootstrap is enabled but token is missing from config', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', '')

    const request = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
      method: 'POST',
      headers: {
        'x-dev-buyer-bootstrap-token': 'any-token',
      },
    })

    const response = await POST_DEV_BUYER_BOOTSTRAP(request)
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store, max-age=0')
    expect(response.headers.get('pragma')).toBe('no-cache')
    expect(body).toEqual({ error: 'not_found' })
  })

  test('bootstraps dev buyer key and routes through existing public v1 models + chat completions', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const bootstrapRequest = new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
        method: 'POST',
        headers: {
          'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
        },
      })

      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(bootstrapRequest)
      const bootstrapBody: unknown = await bootstrapResponse.json()

      expect(bootstrapResponse.status).toBe(200)
      expect(bootstrapResponse.headers.get('cache-control')).toBe('no-store, max-age=0')
      expect(bootstrapResponse.headers.get('pragma')).toBe('no-cache')
      expect(isBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('expected_bootstrap_success_body')
      }

      const modelsRequest = new NextRequest('http://localhost/api/v1/models', {
        method: 'GET',
        headers: {
          authorization: `Bearer ${bootstrapBody.buyerApiKey}`,
        },
      })

      const modelsResponse = await GET_V1_MODELS(modelsRequest)
      const modelsBody = await modelsResponse.json()

      expect(modelsResponse.status).toBe(200)
      expect(modelsBody).toEqual({
        object: 'list',
        data: expect.arrayContaining([
          {
            id: bootstrapBody.model,
            object: 'model',
            created: 0,
            owned_by: 'everyones-api',
          },
        ]),
      })

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bootstrapBody.buyerApiKey}`,
          'content-type': 'application/json',
          'content-length': JSON_CHAT_CONTENT_LENGTH_HEADER_VALUE,
        },
        body: JSON.stringify(
          Object.freeze({
            model: bootstrapBody.model,
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'bootstrap e2e' }]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      const chatBody = await chatResponse.json()

      expect(chatResponse.status).toBe(200)
      expect(chatBody.object).toBe('chat.completion')
      expect(chatBody.model).toBe(bootstrapBody.model)
      expect(chatBody.choices[0]?.message?.role).toBe('assistant')
      expect(typeof chatBody.choices[0]?.message?.content).toBe('string')
      expect(mocks.poolEnd).toHaveBeenCalled()
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('uses default supplier bootstrap profile when sidecar override env is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')
    vi.stubEnv('CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF', '')
    vi.stubEnv('CLIPROXY_SIDECAR_STREAM_MODEL', '')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const response = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )

      const body: unknown = await response.json()
      expect(response.status).toBe(200)
      expect(isBootstrapSuccessBody(body)).toBe(true)
      if (!isBootstrapSuccessBody(body)) {
        throw new Error('expected_bootstrap_success_body')
      }

      expect(body.model).toBe('gpt-5.5')

      const seededAccountResult = await asDatabaseClient(database).query<SupplierAccountSeedRow>(
        'SELECT connector_account_ref, encrypted_credential_ref FROM supplier_accounts WHERE id = $1',
        [SEEDED_SUPPLIER_ACCOUNT_ID],
      )
      const seededQuotaResult = await asDatabaseClient(database).query<SupplierQuotaSeedRow>(
        'SELECT model_allowlist FROM supplier_quota_policies WHERE supplier_account_id = $1 AND status = $2',
        [SEEDED_SUPPLIER_ACCOUNT_ID, 'active'],
      )

      const seededAccount = seededAccountResult.rows[0]
      const seededQuota = seededQuotaResult.rows[0]
      expect(seededAccount).toEqual(
        expect.objectContaining({
          connector_account_ref: 'cliproxy-bootstrap-account-702',
          encrypted_credential_ref: 'kms://dev-supplier-bootstrap-account-702',
        }),
      )
      expect(seededQuota?.model_allowlist).toEqual(['gpt-5.5'])
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('bootstraps sidecar-compatible supplier profile from explicit env override without leaking refs in response', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')
    vi.stubEnv('CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF', 'cliproxy-real-account-override-1')
    vi.stubEnv('CLIPROXY_SIDECAR_STREAM_MODEL', 'gpt-4.1-mini')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const response = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )

      const body: unknown = await response.json()
      expect(response.status).toBe(200)
      expect(isBootstrapSuccessBody(body)).toBe(true)
      if (!isBootstrapSuccessBody(body)) {
        throw new Error('expected_bootstrap_success_body')
      }

      expect(body.model).toBe('gpt-4.1-mini')
      const serializedBody = JSON.stringify(body)
      expect(serializedBody).not.toContain('cliproxy-real-account-override-1')
      expect(serializedBody).not.toContain('buyerUserId')
      expect(serializedBody).not.toContain('buyerApiKeyId')
      expect(serializedBody).not.toContain('supplierUserId')
      expect(serializedBody).not.toContain('supplierAccountId')
      expect(serializedBody).not.toContain('connector')
      expect(serializedBody).not.toContain('credential')
      expect(serializedBody).not.toContain('kms://')
      expect(serializedBody).not.toContain('secret')
      expect(serializedBody).not.toContain('token')
      expect(serializedBody).not.toContain('url')

      const seededAccountResult = await asDatabaseClient(database).query<SupplierAccountSeedRow>(
        'SELECT connector_account_ref, encrypted_credential_ref FROM supplier_accounts WHERE id = $1',
        [SEEDED_SUPPLIER_ACCOUNT_ID],
      )
      const seededQuotaResult = await asDatabaseClient(database).query<SupplierQuotaSeedRow>(
        'SELECT model_allowlist FROM supplier_quota_policies WHERE supplier_account_id = $1 AND status = $2',
        [SEEDED_SUPPLIER_ACCOUNT_ID, 'active'],
      )

      const seededAccount = seededAccountResult.rows[0]
      const seededQuota = seededQuotaResult.rows[0]
      expect(seededAccount?.connector_account_ref).toBe('cliproxy-real-account-override-1')
      expect(seededAccount?.encrypted_credential_ref).toContain('kms://dev-supplier-bootstrap-')
      expect(seededAccount?.encrypted_credential_ref).not.toContain('cliproxy-real-account-override-1')
      expect(seededQuota?.model_allowlist).toEqual(['gpt-4.1-mini'])
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('re-applies sidecar override profile on repeated bootstrap in same database', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      vi.stubEnv('CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF', 'cliproxy-override-a')
      vi.stubEnv('CLIPROXY_SIDECAR_STREAM_MODEL', 'gpt-4.1-mini')

      const firstResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const firstBody: unknown = await firstResponse.json()
      expect(firstResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(firstBody)).toBe(true)
      if (!isBootstrapSuccessBody(firstBody)) {
        throw new Error('expected_first_bootstrap_success_body')
      }

      vi.stubEnv('CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF', 'cliproxy-override-b')
      vi.stubEnv('CLIPROXY_SIDECAR_STREAM_MODEL', 'gpt-4.1')

      const secondResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const secondBody: unknown = await secondResponse.json()
      expect(secondResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(secondBody)).toBe(true)
      if (!isBootstrapSuccessBody(secondBody)) {
        throw new Error('expected_second_bootstrap_success_body')
      }

      const seededAccountResult = await asDatabaseClient(database).query<SupplierAccountSeedRow>(
        'SELECT connector_account_ref, encrypted_credential_ref FROM supplier_accounts WHERE id = $1',
        [SEEDED_SUPPLIER_ACCOUNT_ID],
      )
      const seededQuotaResult = await asDatabaseClient(database).query<SupplierQuotaSeedRow>(
        'SELECT model_allowlist FROM supplier_quota_policies WHERE supplier_account_id = $1 AND status = $2',
        [SEEDED_SUPPLIER_ACCOUNT_ID, 'active'],
      )

      const seededAccount = seededAccountResult.rows[0]
      const seededQuota = seededQuotaResult.rows[0]
      expect(seededAccount?.connector_account_ref).toBe('cliproxy-override-b')
      expect(seededAccount?.encrypted_credential_ref).toContain('kms://dev-supplier-bootstrap-')
      expect(seededQuota?.model_allowlist).toEqual(['gpt-4.1'])
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('returns generic 503 when sidecar override env is enabled with invalid connector account ref', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')
    vi.stubEnv('CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF', '   ')
    vi.stubEnv('CLIPROXY_SIDECAR_STREAM_MODEL', 'gpt-4.1-mini')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const response = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )

      const body = await response.json()
      expect(response.status).toBe(503)
      expect(body).toEqual({ error: 'upstream_unavailable' })
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('bootstrapped buyer key routes non-stream completions through sidecar fixture when configured', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')

    sidecarFixture = await createSidecarFixtureServer()
    sidecarFixture.setMode('success')
    const sidecarFixtureUrl = new URL(sidecarFixture.baseUrl)
    expect(sidecarFixtureUrl.hostname).toBe('127.0.0.1')
    mocks.sidecarConfig = Object.freeze({
      baseUrl: sidecarFixture.baseUrl,
      timeoutMs: 1_000,
      authorizationUrlAllowlist: Object.freeze([sidecarFixture.authorizationAllowlistEntry]),
    })

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const bootstrapBody: unknown = await bootstrapResponse.json()

      expect(bootstrapResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('expected_bootstrap_success_body')
      }

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bootstrapBody.buyerApiKey}`,
          'content-type': 'application/json',
          'content-length': JSON_CHAT_CONTENT_LENGTH_HEADER_VALUE,
        },
        body: JSON.stringify(
          Object.freeze({
            model: bootstrapBody.model,
            stream: false,
            messages: Object.freeze([{ role: 'user', content: 'bootstrap sidecar json' }]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      const chatBody: unknown = await chatResponse.json()

      expect(chatResponse.status).toBe(200)
      expect(isNonStreamChatCompletionBody(chatBody)).toBe(true)
      if (!isNonStreamChatCompletionBody(chatBody)) {
        throw new Error('expected_non_stream_chat_completion_body')
      }
      expect(chatBody.choices[0].message.content).toBe('hello sidecar')
      expect(sidecarFixture.getStreamRequestCount()).toBe(1)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('bootstrapped buyer key works for openai-compatible streaming chat completions', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')

    sidecarFixture = await createSidecarFixtureServer()
    sidecarFixture.setMode('success')
    const sidecarFixtureUrl = new URL(sidecarFixture.baseUrl)
    expect(sidecarFixtureUrl.hostname).toBe('127.0.0.1')
    mocks.sidecarConfig = Object.freeze({
      baseUrl: sidecarFixture.baseUrl,
      timeoutMs: 1_000,
      authorizationUrlAllowlist: Object.freeze([sidecarFixture.authorizationAllowlistEntry]),
    })

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const bootstrapResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const bootstrapBody: unknown = await bootstrapResponse.json()

      expect(bootstrapResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(bootstrapBody)).toBe(true)
      if (!isBootstrapSuccessBody(bootstrapBody)) {
        throw new Error('expected_bootstrap_success_body')
      }

      const chatRequest = new NextRequest('http://localhost/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bootstrapBody.buyerApiKey}`,
          'content-type': 'application/json',
          'content-length': JSON_CHAT_CONTENT_LENGTH_HEADER_VALUE,
        },
        body: JSON.stringify(
          Object.freeze({
            model: bootstrapBody.model,
            stream: true,
            messages: Object.freeze([{ role: 'user', content: 'stream bootstrap e2e' }]),
          }),
        ),
      })

      const chatResponse = await POST_V1_CHAT_COMPLETIONS(chatRequest)
      const streamBodyText = await chatResponse.text()
      const authorizationHeaderValue = `Bearer ${bootstrapBody.buyerApiKey}`

      expect(streamBodyText).not.toContain(bootstrapBody.buyerApiKey)
      expect(streamBodyText).not.toContain('dev-bootstrap-token')
      expect(streamBodyText).not.toContain(authorizationHeaderValue)

      const dataLines = streamBodyText
        .split('\n\n')
        .filter((event) => event.length > 0)
        .map((event) => event.split('\n').find((line) => line.startsWith('data: ')))

      expect(chatResponse.status).toBe(200)
      expect(chatResponse.headers.get('content-type')).toContain('text/event-stream')
      expect(dataLines.at(-1)).toBe('data: [DONE]')
      expect(streamBodyText).toContain('"content":"hello "')
      expect(streamBodyText).toContain('"content":"sidecar"')
      expect(sidecarFixture.getStreamRequestCount()).toBe(1)

      const chunks = dataLines.slice(0, -1).map((line) => {
        expect(line).toBeDefined()
        const parsedChunk: unknown = JSON.parse(line?.slice('data: '.length) ?? '')
        if (!isStreamChunk(parsedChunk)) {
          throw new Error('expected_stream_chunk')
        }
        return parsedChunk
      })

      const deltas = chunks.map((chunk) => chunk.choices[0].delta)
      const finishReasons = chunks.map((chunk) => chunk.choices[0].finish_reason)

      expect(deltas[0]).toEqual(Object.freeze({ role: 'assistant' }))
      expect(deltas.some((delta) => typeof delta.content === 'string')).toBe(true)
      expect(deltas.at(-1)).toEqual(Object.freeze({}))
      expect(finishReasons.at(-1)).toBe('stop')
      expect(finishReasons.slice(0, -1).every((reason) => reason === null)).toBe(true)
      expect(chunks.every((chunk) => chunk.model === bootstrapBody.model)).toBe(true)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })

  test('serializes bootstrap key rotation in transaction with row lock before revoke/create and commits on success', async () => {
    const queryCalls: Array<Readonly<{ text: string; params?: readonly unknown[] }>> = []

    const fakeClient: DatabaseClient = Object.freeze({
      query: vi.fn(async (text: string, params?: readonly unknown[]) => {
        queryCalls.push(Object.freeze({ text, params }))

        if (text.includes('INSERT INTO buyer_api_keys') && text.includes('RETURNING')) {
          return Object.freeze({
            rows: [
              Object.freeze({
                id: '00000000-0000-0000-0000-000000000999',
                buyer_user_id: '10000000-0000-0000-0000-000000000701',
                key_prefix: 'eak_test',
                key_hash: 'hash',
                status: 'active',
                created_at: new Date().toISOString(),
                last_used_at: null,
                revoked_at: null,
              }),
            ],
          })
        }

        return Object.freeze({ rows: [] })
      }),
    }) as DatabaseClient

    await bootstrapDevBuyerHarness(fakeClient)

    const beginIndex = queryCalls.findIndex((call) => call.text.trim() === 'BEGIN')
    const lockIndex = queryCalls.findIndex(
      (call) => call.text.includes('SELECT id FROM users') && call.text.includes('FOR UPDATE'),
    )
    const revokeIndex = queryCalls.findIndex(
      (call) => call.text.includes('UPDATE buyer_api_keys') && call.text.includes("status = 'revoked'"),
    )
    const insertIndex = queryCalls.findIndex((call) => call.text.includes('INSERT INTO buyer_api_keys'))
    const commitIndex = queryCalls.findIndex((call) => call.text.trim() === 'COMMIT')

    expect(beginIndex).toBeGreaterThanOrEqual(0)
    expect(lockIndex).toBeGreaterThan(beginIndex)
    expect(revokeIndex).toBeGreaterThan(lockIndex)
    expect(insertIndex).toBeGreaterThan(revokeIndex)
    expect(commitIndex).toBeGreaterThan(insertIndex)

    const lockCall = queryCalls[lockIndex]
    expect(lockCall?.params).toEqual(['10000000-0000-0000-0000-000000000701'])
  })

  test('rolls back transaction when key creation fails', async () => {
    const queryCalls: Array<Readonly<{ text: string; params?: readonly unknown[] }>> = []

    const fakeClient: DatabaseClient = Object.freeze({
      query: vi.fn(async (text: string, params?: readonly unknown[]) => {
        queryCalls.push(Object.freeze({ text, params }))

        if (text.includes('INSERT INTO buyer_api_keys') && text.includes('RETURNING')) {
          throw new Error('create_failed')
        }

        return Object.freeze({ rows: [] })
      }),
    }) as DatabaseClient

    await expect(bootstrapDevBuyerHarness(fakeClient)).rejects.toThrow('create_failed')

    const beginIndex = queryCalls.findIndex((call) => call.text.trim() === 'BEGIN')
    const rollbackIndex = queryCalls.findIndex((call) => call.text.trim() === 'ROLLBACK')
    const commitIndex = queryCalls.findIndex((call) => call.text.trim() === 'COMMIT')

    expect(beginIndex).toBeGreaterThanOrEqual(0)
    expect(rollbackIndex).toBeGreaterThan(beginIndex)
    expect(commitIndex).toBe(-1)
  })

  test('preserves original error when rollback fails', async () => {
    const fakeClient: DatabaseClient = Object.freeze({
      query: vi.fn(async (text: string) => {
        if (text.trim() === 'ROLLBACK') {
          throw new Error('rollback_failed')
        }

        if (text.includes('INSERT INTO buyer_api_keys') && text.includes('RETURNING')) {
          throw new Error('create_failed')
        }

        return Object.freeze({ rows: [] })
      }),
    }) as DatabaseClient

    await expect(bootstrapDevBuyerHarness(fakeClient)).rejects.toThrow('create_failed')
  })

  test('keeps only one active bootstrap key across repeated calls and latest key authenticates', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_ENABLED', 'true')
    vi.stubEnv('DEV_BUYER_BOOTSTRAP_TOKEN', 'dev-bootstrap-token')

    const database = await createMigratedDatabase()
    mocks.state.database = database

    try {
      const firstResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const firstBody: unknown = await firstResponse.json()
      expect(firstResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(firstBody)).toBe(true)
      if (!isBootstrapSuccessBody(firstBody)) {
        throw new Error('expected_first_bootstrap_success_body')
      }

      const secondResponse = await POST_DEV_BUYER_BOOTSTRAP(
        new NextRequest('http://localhost/api/auth/dev-buyer-bootstrap', {
          method: 'POST',
          headers: {
            'x-dev-buyer-bootstrap-token': 'dev-bootstrap-token',
          },
        }),
      )
      const secondBody: unknown = await secondResponse.json()
      expect(secondResponse.status).toBe(200)
      expect(isBootstrapSuccessBody(secondBody)).toBe(true)
      if (!isBootstrapSuccessBody(secondBody)) {
        throw new Error('expected_second_bootstrap_success_body')
      }

      const activeNamedKeyCountResult = await asDatabaseClient(database).query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM buyer_api_keys WHERE buyer_user_id = $1 AND name = 'dev buyer bootstrap key' AND status = 'active'",
        [SEEDED_BUYER_USER_ID],
      )

      expect(activeNamedKeyCountResult.rows[0]?.count).toBe('1')

      const oldKeyModelsResponse = await GET_V1_MODELS(
        new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: {
            authorization: `Bearer ${firstBody.buyerApiKey}`,
          },
        }),
      )
      expect(oldKeyModelsResponse.status).toBe(401)

      const latestKeyModelsResponse = await GET_V1_MODELS(
        new NextRequest('http://localhost/api/v1/models', {
          method: 'GET',
          headers: {
            authorization: `Bearer ${secondBody.buyerApiKey}`,
          },
        }),
      )
      expect(latestKeyModelsResponse.status).toBe(200)
    } finally {
      await closeDatabaseIfSupported(database)
    }
  })
})
