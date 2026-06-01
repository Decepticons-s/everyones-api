import { PGlite } from '@electric-sql/pglite'
import { describe, expect, test, vi } from 'vitest'

import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import { applyMigrations } from '@/modules/database/migration-runner'
import type { DatabaseClient } from '@/modules/database/postgres'
import {
  readGatewayLedgerSmokeEnv,
  runGatewayLedgerSmoke,
  sanitizeGatewayLedgerSmokeError,
  serializeGatewayLedgerSmokeResult,
} from '../../scripts/gateway-ledger-smoke'

type Fixture = Readonly<{
  buyerApiKeyId: string
  buyerApiKey: string
  buyerKeyPrefix: string
}>

type FetchStub = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Promise<Response>

const BUYER_USER_ID = '10000000-0000-0000-0000-000000000701'
const SUPPLIER_USER_ID = '10000000-0000-0000-0000-000000000702'
const BUYER_API_KEY_ID = '30000000-0000-0000-0000-000000000701'
const SUPPLIER_ACCOUNT_ID = '20000000-0000-0000-0000-000000000702'
const GATEWAY_REQUEST_ID = '90000000-0000-0000-0000-000000000701'
const ROUTE_ATTEMPT_ID = '91000000-0000-0000-0000-000000000701'

async function createMigratedDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await applyMigrations(database as DatabaseClient)
  return database
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function seedFixture(database: PGlite): Promise<Fixture> {
  await database.query(`
INSERT INTO users (id, email, display_name, status)
VALUES
  ('10000000-0000-0000-0000-000000000701', 'ledger-buyer@example.com', 'Ledger Buyer', 'active'),
  ('10000000-0000-0000-0000-000000000702', 'ledger-supplier@example.com', 'Ledger Supplier', 'active')
`)
  await database.query(`
INSERT INTO user_roles (user_id, role_id)
VALUES
  ('10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-000000000002')
`)
  await database.query(`
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES
  ('50000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701', 'buyer_cash', 'USD', 'active', 100000),
  ('50000000-0000-0000-0000-000000000702', '10000000-0000-0000-0000-000000000702', 'supplier_payable', 'USD', 'active', 0)
`)
  await database.query(`
INSERT INTO supplier_connector_sessions (id, supplier_user_id, provider, connector_type, connector_session_ref, authorization_url, status, expires_at)
VALUES ('40000000-0000-0000-0000-000000000702', '10000000-0000-0000-0000-000000000702', 'openai', 'mock', 'ledger-session', 'https://localhost/connect', 'pending', '2099-01-01T00:00:00.000Z')
`)
  await database.query(`
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  provider,
  plan_tier,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state
)
VALUES (
  '20000000-0000-0000-0000-000000000702',
  '40000000-0000-0000-0000-000000000702',
  '10000000-0000-0000-0000-000000000702',
  'openai',
  'plus',
  'Ledger Supplier Account',
  'cliproxy_sidecar',
  'ledger-auth',
  'ledger-auth',
  'kms://ledger-supplier',
  'active',
  'healthy'
)
`)

  const material = await createBuyerApiKeyMaterial()
  const repository = createBuyerApiKeyRepository(database as DatabaseClient)
  await repository.createBuyerApiKey(
    Object.freeze({
      id: BUYER_API_KEY_ID,
      buyerUserId: BUYER_USER_ID,
      keyPrefix: material.prefix,
      keyHash: material.hash,
      status: 'active',
      name: 'ledger smoke key',
    }),
  )

  return Object.freeze({
    buyerApiKeyId: BUYER_API_KEY_ID,
    buyerApiKey: material.plaintextKey,
    buyerKeyPrefix: material.prefix,
  })
}

async function insertSettledLedgerRows(database: PGlite, buyerApiKeyId: string): Promise<void> {
  await database.query(
    `
INSERT INTO gateway_requests (
  id,
  supplier_user_id,
  supplier_account_id,
  buyer_user_id,
  buyer_api_key_id,
  selected_tier,
  selected_auth_id,
  execution_session_id,
  provider,
  model,
  status,
  started_at,
  completed_at,
  upstream_request_id,
  supplier_payout_state
)
VALUES ($1, $2, $3, $4, $5, 'plus', 'ledger-auth', 'ledger-execution', 'openai', 'gpt-5.5', 'completed', NOW(), NOW(), 'ledger-upstream', 'settled')
`,
    [GATEWAY_REQUEST_ID, SUPPLIER_USER_ID, SUPPLIER_ACCOUNT_ID, BUYER_USER_ID, buyerApiKeyId],
  )
  await database.query(
    `
INSERT INTO route_attempts (id, gateway_request_id, connector_type, status, routed_at, completed_at)
VALUES ($1, $2, 'cliproxy_sidecar', 'completed', NOW(), NOW())
`,
    [ROUTE_ATTEMPT_ID, GATEWAY_REQUEST_ID],
  )
  await database.query(
    `
INSERT INTO usage_events (id, gateway_request_id, route_attempt_id, event_type, occurred_at, payload)
VALUES
  ('92000000-0000-0000-0000-000000000701', $1, $2, 'usage_received', NOW(), '{"inputTokens":1000,"outputTokens":1000}'::jsonb),
  ('92000000-0000-0000-0000-000000000702', $1, $2, 'completed', NOW(), '{}'::jsonb)
`,
    [GATEWAY_REQUEST_ID, ROUTE_ATTEMPT_ID],
  )
  await database.query(
    `
INSERT INTO wallet_transactions (id, wallet_id, amount_usd_cents, balance_after_usd_cents, reason, gateway_request_id)
VALUES
  ('93000000-0000-0000-0000-000000000701', '50000000-0000-0000-0000-000000000701', -3, 99997, 'request_charge', $1),
  ('93000000-0000-0000-0000-000000000702', '50000000-0000-0000-0000-000000000702', 2, 2, 'supplier_payout', $1)
`,
    [GATEWAY_REQUEST_ID],
  )
}

describe('gateway ledger smoke script', () => {
  test('runs a real gateway request and verifies settled ledger rows without serializing the key', async () => {
    const database = await createMigratedDatabase()
    const fixture = await seedFixture(database)
    const env = readGatewayLedgerSmokeEnv({
      BUYER_BASE_URL: 'https://gateway.example.com/api/v1/',
      BUYER_API_KEY: fixture.buyerApiKey,
      SMOKE_MODEL: 'gpt-5.5',
      LEDGER_SMOKE_POLL_ATTEMPTS: '1',
    })
    const fetchMock = vi.fn<FetchStub>(async (input, init) => {
      expect(String(input)).toBe('https://gateway.example.com/api/v1/chat/completions')
      expect(init?.headers).toEqual(expect.objectContaining({ authorization: `Bearer ${fixture.buyerApiKey}` }))
      await insertSettledLedgerRows(database, fixture.buyerApiKeyId)

      return jsonResponse({
        id: 'chatcmpl_ledger',
        object: 'chat.completion',
        created: 1780260000,
        model: 'gpt-5.5',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ledger-smoke-ok' }, finish_reason: 'stop' }],
      })
    })

    const result = await runGatewayLedgerSmoke({
      env,
      databaseClient: database as DatabaseClient,
      fetch: fetchMock as typeof fetch,
      sleep: async () => undefined,
    })
    const serialized = serializeGatewayLedgerSmokeResult(result)

    expect(result.checks).toEqual([
      { name: 'buyer-key', status: 'ok', keyPrefix: fixture.buyerKeyPrefix, selectedTier: 'plus' },
      {
        name: 'gateway-ledger',
        status: 'ok',
        gatewayRequestId: GATEWAY_REQUEST_ID,
        buyerChargeUsdCents: 3,
        supplierPayoutState: 'settled',
        supplierPayoutUsdCents: 2,
      },
    ])
    expect(serialized).toContain(fixture.buyerKeyPrefix)
    expect(serialized).not.toContain(fixture.buyerApiKey)
  })

  test('fails when the gateway response succeeds but the ledger does not settle', async () => {
    const database = await createMigratedDatabase()
    const fixture = await seedFixture(database)
    const env = readGatewayLedgerSmokeEnv({
      BUYER_BASE_URL: 'https://gateway.example.com/api/v1',
      BUYER_API_KEY: fixture.buyerApiKey,
      SMOKE_MODEL: 'gpt-5.5',
      LEDGER_SMOKE_POLL_ATTEMPTS: '1',
    })
    const fetchMock = vi.fn<FetchStub>(async () =>
      jsonResponse({
        id: 'chatcmpl_ledger',
        object: 'chat.completion',
        created: 1780260000,
        model: 'gpt-5.5',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ledger-smoke-ok' }, finish_reason: 'stop' }],
      }),
    )

    await expect(
      runGatewayLedgerSmoke({
        env,
        databaseClient: database as DatabaseClient,
        fetch: fetchMock as typeof fetch,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(/gateway_ledger_smoke_ledger_not_settled/)
  })

  test('redacts key-shaped secrets from failures', () => {
    const error = sanitizeGatewayLedgerSmokeError(
      new Error('failed for eak_sensitivebuyerkey and postgres://user:pass@example/db'),
      ['eak_sensitivebuyerkey'],
    )

    expect(error.message).not.toContain('eak_sensitivebuyerkey')
    expect(error.message).not.toContain('postgres://user:pass@example/db')
    expect(error.message).toContain('[REDACTED]')
  })
})
