import { randomUUID } from 'crypto'

import { loadEnvConfig } from '@next/env'

import { loadConfig } from '@/config/env'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'

loadEnvConfig(process.cwd())

const SUPPLIER_ROLE_ID = '00000000-0000-0000-0000-000000000002'
const SESSION_REF_PREFIX = 'operator-import:cpa-auth-file:'
const SUPPLIER_IMPORT_AUTH_FILE_REF_ENV = 'SUPPLIER_IMPORT_AUTH_FILE_REF'
const SUPPLIER_IMPORT_SUPPLIER_USER_ID_ENV = 'SUPPLIER_IMPORT_SUPPLIER_USER_ID'
const SUPPLIER_IMPORT_PROVIDER_ENV = 'SUPPLIER_IMPORT_PROVIDER'
const SUPPLIER_IMPORT_PLAN_TIER_ENV = 'SUPPLIER_IMPORT_PLAN_TIER'
const SUPPLIER_IMPORT_ACCOUNT_LABEL_ENV = 'SUPPLIER_IMPORT_ACCOUNT_LABEL'
const SUPPLIER_IMPORT_ROUTE_WEIGHT_ENV = 'SUPPLIER_IMPORT_ROUTE_WEIGHT'
const MAX_AUTH_FILE_REF_LENGTH = 256
const MAX_ACCOUNT_LABEL_LENGTH = 256
const AUTH_FILE_REF_PATTERN = /^[A-Za-z0-9._@+-]+\.json$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PROVIDERS = Object.freeze(new Set(['openai', 'anthropic', 'gemini']))

type ImportSummary = Readonly<{
  status: 'created' | 'exists'
  supplierAccountId: string
  supplierUserId: string
  provider: string
  planTier: string
  accountLabel: string
  connectorAccountRef: string
  healthState: string
}>

function readRequiredEnv(name: string): string {
  const value = (process.env[name] ?? '').trim()

  if (!value) {
    throw new Error(`${name} is required`)
  }

  return value
}

function readOptionalEnv(name: string): string | null {
  const value = (process.env[name] ?? '').trim()

  return value.length > 0 ? value : null
}

function assertValidAuthFileRef(value: string): void {
  if (value.length > MAX_AUTH_FILE_REF_LENGTH || value.includes('/') || value.includes('\\') || !AUTH_FILE_REF_PATTERN.test(value)) {
    throw new Error(`${SUPPLIER_IMPORT_AUTH_FILE_REF_ENV} must be a safe auth JSON filename`)
  }
}

function assertValidSupplierUserId(value: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new Error(`${SUPPLIER_IMPORT_SUPPLIER_USER_ID_ENV} must be a UUID`)
  }
}

function parseProvider(value: string | null): string {
  const provider = value ?? 'openai'

  if (!PROVIDERS.has(provider)) {
    throw new Error(`${SUPPLIER_IMPORT_PROVIDER_ENV} must be one of openai, anthropic, gemini`)
  }

  return provider
}

function inferPlanTier(authFileRef: string): string {
  const withoutExtension = authFileRef.replace(/\.json$/u, '')
  const suffix = withoutExtension.slice(withoutExtension.lastIndexOf('-') + 1).toLowerCase()

  if (suffix === 'prolite') {
    return 'pro'
  }

  if (suffix === 'plus' || suffix === 'pro' || suffix === 'free') {
    return suffix
  }

  return 'plus'
}

function normalizePlanTier(value: string | null, authFileRef: string): string {
  const planTier = (value ?? inferPlanTier(authFileRef)).trim().toLowerCase()

  if (!/^[a-z0-9_-]{1,64}$/u.test(planTier)) {
    throw new Error(`${SUPPLIER_IMPORT_PLAN_TIER_ENV} must be a short tier code`)
  }

  return planTier
}

function deriveAccountLabel(authFileRef: string, planTier: string): string {
  const withoutPrefix = authFileRef.startsWith('codex-') ? authFileRef.slice('codex-'.length) : authFileRef
  const withoutExtension = withoutPrefix.replace(/\.json$/u, '')
  const suffix = `-${planTier}`
  const labelBase = withoutExtension.toLowerCase().endsWith(suffix) ? withoutExtension.slice(0, -suffix.length) : withoutExtension

  return `${labelBase} (${planTier})`
}

function normalizeAccountLabel(value: string | null, authFileRef: string, planTier: string): string {
  const accountLabel = value ?? deriveAccountLabel(authFileRef, planTier)

  if (accountLabel.trim() !== accountLabel || accountLabel.length === 0 || accountLabel.length > MAX_ACCOUNT_LABEL_LENGTH) {
    throw new Error(`${SUPPLIER_IMPORT_ACCOUNT_LABEL_ENV} must be a non-empty trimmed label`)
  }

  return accountLabel
}

function parseRouteWeight(value: string | null): number {
  if (value === null) {
    return 100
  }

  const routeWeight = Number.parseInt(value, 10)

  if (!Number.isInteger(routeWeight) || routeWeight <= 0 || routeWeight > 10_000 || String(routeWeight) !== value) {
    throw new Error(`${SUPPLIER_IMPORT_ROUTE_WEIGHT_ENV} must be a positive integer`)
  }

  return routeWeight
}

async function main(): Promise<void> {
  const authFileRef = readRequiredEnv(SUPPLIER_IMPORT_AUTH_FILE_REF_ENV)
  const supplierUserId = readRequiredEnv(SUPPLIER_IMPORT_SUPPLIER_USER_ID_ENV)
  assertValidAuthFileRef(authFileRef)
  assertValidSupplierUserId(supplierUserId)

  const provider = parseProvider(readOptionalEnv(SUPPLIER_IMPORT_PROVIDER_ENV))
  const planTier = normalizePlanTier(readOptionalEnv(SUPPLIER_IMPORT_PLAN_TIER_ENV), authFileRef)
  const accountLabel = normalizeAccountLabel(readOptionalEnv(SUPPLIER_IMPORT_ACCOUNT_LABEL_ENV), authFileRef, planTier)
  const routeWeight = parseRouteWeight(readOptionalEnv(SUPPLIER_IMPORT_ROUTE_WEIGHT_ENV))
  const config = loadConfig()
  const pool = createDatabasePool(config.databaseUrl)

  try {
    const summary = await withDatabaseClient(pool, async (client): Promise<ImportSummary> => {
      await client.query('BEGIN')

      try {
        const supplierUser = await client.query<Readonly<{ id: string; status: string; has_supplier_role: boolean }>>(
          `
SELECT
  users.id,
  users.status,
  EXISTS (
    SELECT 1
    FROM user_roles
    WHERE user_roles.user_id = users.id
      AND user_roles.role_id = $2
  ) AS has_supplier_role
FROM users
WHERE users.id = $1
`,
          [supplierUserId, SUPPLIER_ROLE_ID],
        )
        const supplierUserRow = supplierUser.rows[0]

        if (!supplierUserRow || supplierUserRow.status !== 'active' || !supplierUserRow.has_supplier_role) {
          throw new Error('supplier_user_must_be_active_with_supplier_role')
        }

        const existingAccount = await client.query<
          Readonly<{
            id: string
            supplier_user_id: string
            provider: string
            plan_tier: string
            account_label: string
            connector_account_ref: string
            health_state: string
          }>
        >(
          `
SELECT id, supplier_user_id, provider, plan_tier, account_label, connector_account_ref, health_state
FROM supplier_accounts
WHERE connector_account_ref = $1
`,
          [authFileRef],
        )
        const existingAccountRow = existingAccount.rows[0]

        if (existingAccountRow) {
          if (existingAccountRow.supplier_user_id !== supplierUserId || existingAccountRow.provider !== provider) {
            throw new Error('auth_file_already_imported_for_different_supplier_or_provider')
          }

          await client.query('COMMIT')

          return Object.freeze({
            status: 'exists' as const,
            supplierAccountId: existingAccountRow.id,
            supplierUserId: existingAccountRow.supplier_user_id,
            provider: existingAccountRow.provider,
            planTier: existingAccountRow.plan_tier,
            accountLabel: existingAccountRow.account_label,
            connectorAccountRef: existingAccountRow.connector_account_ref,
            healthState: existingAccountRow.health_state,
          })
        }

        const connectorSessionId = randomUUID()
        const supplierAccountId = randomUUID()
        const connectorSessionRef = `${SESSION_REF_PREFIX}${authFileRef}`
        const authorizationUrl = `operator-import://cpa-auth-file/${encodeURIComponent(authFileRef)}`
        const encryptedCredentialRef = `cpa-authfile:${authFileRef}`

        await client.query(
          `
INSERT INTO supplier_connector_sessions (
  id,
  supplier_user_id,
  supplier_role_id,
  provider,
  connector_type,
  connector_session_ref,
  authorization_url,
  status,
  expires_at,
  completed_at
)
VALUES ($1, $2, $3, $4, 'cliproxy_sidecar', $5, $6, 'completed', NOW(), NOW())
`,
          [connectorSessionId, supplierUserId, SUPPLIER_ROLE_ID, provider, connectorSessionRef, authorizationUrl],
        )

        const createdAccount = await client.query<
          Readonly<{
            id: string
            supplier_user_id: string
            provider: string
            plan_tier: string
            account_label: string
            connector_account_ref: string
            health_state: string
          }>
        >(
          `
INSERT INTO supplier_accounts (
  id,
  connector_session_id,
  supplier_user_id,
  supplier_role_id,
  provider,
  plan_tier,
  account_label,
  connector_type,
  auth_id,
  connector_account_ref,
  encrypted_credential_ref,
  status,
  health_state,
  route_weight
)
VALUES ($1, $2, $3, $4, $5, $6, $7, 'cliproxy_sidecar', $8, $8, $9, 'connected', 'unknown', $10)
RETURNING id, supplier_user_id, provider, plan_tier, account_label, connector_account_ref, health_state
`,
          [
            supplierAccountId,
            connectorSessionId,
            supplierUserId,
            SUPPLIER_ROLE_ID,
            provider,
            planTier,
            accountLabel,
            authFileRef,
            encryptedCredentialRef,
            routeWeight,
          ],
        )
        const createdAccountRow = createdAccount.rows[0]

        if (!createdAccountRow) {
          throw new Error('supplier_account_import_failed')
        }

        await client.query('COMMIT')

        return Object.freeze({
          status: 'created' as const,
          supplierAccountId: createdAccountRow.id,
          supplierUserId: createdAccountRow.supplier_user_id,
          provider: createdAccountRow.provider,
          planTier: createdAccountRow.plan_tier,
          accountLabel: createdAccountRow.account_label,
          connectorAccountRef: createdAccountRow.connector_account_ref,
          healthState: createdAccountRow.health_state,
        })
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Preserve the original failure; rollback diagnostics would not be actionable here.
        }

        throw error
      }
    })

    console.log(JSON.stringify(summary, null, 2))
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
