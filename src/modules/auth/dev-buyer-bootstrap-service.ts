import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import { createBuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import type { DatabaseClient } from '@/modules/database/postgres'

const BUYER_ROLE_ID = '00000000-0000-0000-0000-000000000001'
const SUPPLIER_ROLE_ID = '00000000-0000-0000-0000-000000000002'

const BUYER_USER_ID = '10000000-0000-0000-0000-000000000701'
const SUPPLIER_USER_ID = '10000000-0000-0000-0000-000000000702'
const BUYER_WALLET_ID = '50000000-0000-0000-0000-000000000701'
const SUPPLIER_WALLET_ID = '50000000-0000-0000-0000-000000000702'
const DEV_BUYER_BOOTSTRAP_BALANCE_USD_CENTS = 100_000
const SUPPLIER_CONNECTOR_SESSION_ID = '40000000-0000-0000-0000-000000000702'
const SUPPLIER_ACCOUNT_ID = '20000000-0000-0000-0000-000000000702'
const SUPPLIER_QUOTA_POLICY_ID = '30000000-0000-0000-0000-000000000702'
const MODEL = 'gpt-5.5'
const SUPPLIER_CONNECTOR_ACCOUNT_REF = 'cliproxy-bootstrap-account-702'
const SUPPLIER_ENCRYPTED_CREDENTIAL_REF = 'kms://dev-supplier-bootstrap-account-702'
const DEV_BUYER_BOOTSTRAP_KEY_NAME = 'dev buyer bootstrap key'

export type DevBuyerBootstrapSupplierProfile = Readonly<{
  connectorAccountRef: string
  encryptedCredentialRef: string
  model: string
}>

type DevBuyerBootstrapOptions = Readonly<{
  supplierProfile?: DevBuyerBootstrapSupplierProfile
}>

export type DevBuyerBootstrapResult = Readonly<{
  buyerApiKey: string
  buyerUserId: string
  buyerApiKeyId: string
  supplierUserId: string
  supplierAccountId: string
  model: string
}>

export async function bootstrapDevBuyerHarness(
  client: DatabaseClient,
  options: DevBuyerBootstrapOptions = Object.freeze({}),
): Promise<DevBuyerBootstrapResult> {
  const supplierProfile = options.supplierProfile ?? createDefaultSupplierProfile()
  const buyerApiKeyRepository = createBuyerApiKeyRepository(client)
  const keyMaterial = await createBuyerApiKeyMaterial()
  const buyerApiKeyId = crypto.randomUUID()

  try {
    await client.query('BEGIN')

    await ensureBuyerFixture(client)
    await ensureSupplierFixture(client, supplierProfile)
    await ensureSupplierQuotaFixture(client, supplierProfile)
    await lockBootstrapBuyerRow(client)

    await revokeActiveBootstrapKeys(client)

    await buyerApiKeyRepository.createBuyerApiKey(
      Object.freeze({
        id: buyerApiKeyId,
        buyerUserId: BUYER_USER_ID,
        keyPrefix: keyMaterial.prefix,
        keyHash: keyMaterial.hash,
        status: 'active',
        name: DEV_BUYER_BOOTSTRAP_KEY_NAME,
      }),
    )

    await client.query('COMMIT')
  } catch (error: unknown) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Preserve original bootstrap failure and avoid leaking rollback internals.
    }
    throw error
  }

  return Object.freeze({
    buyerApiKey: keyMaterial.plaintextKey,
    buyerUserId: BUYER_USER_ID,
    buyerApiKeyId,
    supplierUserId: SUPPLIER_USER_ID,
    supplierAccountId: SUPPLIER_ACCOUNT_ID,
    model: supplierProfile.model,
  })
}

function createDefaultSupplierProfile(): DevBuyerBootstrapSupplierProfile {
  return Object.freeze({
    connectorAccountRef: SUPPLIER_CONNECTOR_ACCOUNT_REF,
    encryptedCredentialRef: SUPPLIER_ENCRYPTED_CREDENTIAL_REF,
    model: MODEL,
  })
}

async function lockBootstrapBuyerRow(client: DatabaseClient): Promise<void> {
  await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [BUYER_USER_ID])
}

async function revokeActiveBootstrapKeys(client: DatabaseClient): Promise<void> {
  await client.query(
    `
UPDATE buyer_api_keys
SET status = 'revoked',
    revoked_at = NOW()
WHERE buyer_user_id = $1
  AND name = $2
  AND status = 'active'
`,
    [BUYER_USER_ID, DEV_BUYER_BOOTSTRAP_KEY_NAME],
  )
}

async function ensureBuyerFixture(client: DatabaseClient): Promise<void> {
  await client.query(
    'INSERT INTO users (id, email, display_name, status) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
    [BUYER_USER_ID, 'dev-buyer-bootstrap@example.com', 'Dev Buyer Bootstrap', 'active'],
  )

  await client.query(
    'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT (user_id, role_id) DO NOTHING',
    [BUYER_USER_ID, BUYER_ROLE_ID],
  )

  await client.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ($1, $2, 'buyer_cash', 'USD', 'active', $3)
ON CONFLICT (user_id, wallet_type, currency) DO UPDATE
SET balance_usd_cents = $3, status = 'active', updated_at = NOW()
`,
    [BUYER_WALLET_ID, BUYER_USER_ID, DEV_BUYER_BOOTSTRAP_BALANCE_USD_CENTS],
  )
}

async function ensureSupplierFixture(
  client: DatabaseClient,
  supplierProfile: DevBuyerBootstrapSupplierProfile,
): Promise<void> {
  await client.query(
    'INSERT INTO users (id, email, display_name, status) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
    [SUPPLIER_USER_ID, 'dev-supplier-bootstrap@example.com', 'Dev Supplier Bootstrap', 'active'],
  )

  await client.query(
    'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT (user_id, role_id) DO NOTHING',
    [SUPPLIER_USER_ID, SUPPLIER_ROLE_ID],
  )

  await client.query(
    `
INSERT INTO wallets (id, user_id, wallet_type, currency, status, balance_usd_cents)
VALUES ($1, $2, 'supplier_payable', 'USD', 'active', 0)
ON CONFLICT (user_id, wallet_type, currency) DO NOTHING
`,
    [SUPPLIER_WALLET_ID, SUPPLIER_USER_ID],
  )

  await client.query(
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
ON CONFLICT (id) DO NOTHING
`,
    [SUPPLIER_CONNECTOR_SESSION_ID, SUPPLIER_USER_ID, 'dev-mock-session-702'],
  )

  await client.query(
    `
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
VALUES ($1, $2, $3, 'openai', 'plus', $4, 'cliproxy_sidecar', $5, $5, $6, 'active', 'healthy')
ON CONFLICT (id) DO UPDATE
SET connector_session_id = EXCLUDED.connector_session_id,
    supplier_user_id = EXCLUDED.supplier_user_id,
    provider = EXCLUDED.provider,
    plan_tier = EXCLUDED.plan_tier,
    account_label = EXCLUDED.account_label,
    connector_type = EXCLUDED.connector_type,
    auth_id = EXCLUDED.auth_id,
    connector_account_ref = EXCLUDED.connector_account_ref,
    encrypted_credential_ref = EXCLUDED.encrypted_credential_ref,
    status = EXCLUDED.status,
    health_state = EXCLUDED.health_state
`,
    [
      SUPPLIER_ACCOUNT_ID,
      SUPPLIER_CONNECTOR_SESSION_ID,
      SUPPLIER_USER_ID,
      'Dev Supplier Bootstrap Account',
      supplierProfile.connectorAccountRef,
      supplierProfile.encryptedCredentialRef,
    ],
  )
}

async function ensureSupplierQuotaFixture(
  client: DatabaseClient,
  supplierProfile: DevBuyerBootstrapSupplierProfile,
): Promise<void> {
  await client.query(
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
VALUES ($1, $2, 1, 50, 'monthly', $3::jsonb, 'active', NOW())
ON CONFLICT (supplier_account_id) WHERE status = 'active' DO UPDATE
SET model_allowlist = EXCLUDED.model_allowlist,
    sellable_percentage = EXCLUDED.sellable_percentage,
    activated_at = COALESCE(supplier_quota_policies.activated_at, EXCLUDED.activated_at)
`,
    [SUPPLIER_QUOTA_POLICY_ID, SUPPLIER_ACCOUNT_ID, JSON.stringify([supplierProfile.model])],
  )
}
