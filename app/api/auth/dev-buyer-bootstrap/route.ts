import { createHash, timingSafeEqual } from 'node:crypto'

import { NextResponse, type NextRequest } from 'next/server'

import { loadConfig } from '@/config/env'
import {
  bootstrapDevBuyerHarness,
  type DevBuyerBootstrapSupplierProfile,
} from '@/modules/auth/dev-buyer-bootstrap-service'
import { createDatabasePool, withDatabaseClient } from '@/modules/database/postgres'
import { createStructuredLog } from '@/modules/observability/logger'

const DEV_BUYER_BOOTSTRAP_RESPONSE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
})

function createDevBuyerBootstrapResponse(body: Readonly<Record<string, string>>, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: DEV_BUYER_BOOTSTRAP_RESPONSE_HEADERS,
  })
}

const DEV_SIDE_CAR_CONNECTOR_REF_MAX_LENGTH = 512
const DEV_SIDE_CAR_MODEL_MAX_LENGTH = 256
const DEV_SIDE_CAR_ENCRYPTED_CREDENTIAL_REF_MAX_LENGTH = 512
const DISALLOWED_BOUNDARY_CHARACTER_PATTERN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

function isDevBuyerBootstrapAllowed(request: NextRequest): boolean {
  const isAllowedEnvironment = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
  if (!isAllowedEnvironment) {
    return false
  }

  if (process.env.DEV_BUYER_BOOTSTRAP_ENABLED !== 'true') {
    return false
  }

  const configuredToken = process.env.DEV_BUYER_BOOTSTRAP_TOKEN
  if (typeof configuredToken !== 'string' || configuredToken.length === 0) {
    return false
  }

  const requestToken = request.headers.get('x-dev-buyer-bootstrap-token')
  if (typeof requestToken !== 'string' || requestToken.length === 0) {
    return false
  }

  const configuredTokenBytes = Buffer.from(configuredToken, 'utf8')
  const requestTokenBytes = Buffer.from(requestToken, 'utf8')

  if (configuredTokenBytes.length !== requestTokenBytes.length) {
    return false
  }

  return timingSafeEqual(configuredTokenBytes, requestTokenBytes)
}

function resolveDevBuyerBootstrapSupplierProfileFromEnv(): DevBuyerBootstrapSupplierProfile | null {
  const connectorAccountRefFromEnv = process.env.CLIPROXY_SIDECAR_CONNECTOR_ACCOUNT_REF
  const modelFromEnv = process.env.CLIPROXY_SIDECAR_STREAM_MODEL

  const connectorAccountRef = (connectorAccountRefFromEnv ?? '').trim()
  const model = (modelFromEnv ?? '').trim()

  const hasConnectorOverride = connectorAccountRef.length > 0
  const hasModelOverride = model.length > 0
  if (!hasConnectorOverride && !hasModelOverride) {
    return null
  }

  if (!isValidBootstrapBoundaryTextRef(connectorAccountRef, DEV_SIDE_CAR_CONNECTOR_REF_MAX_LENGTH)) {
    throw new Error('dev_buyer_bootstrap_invalid_supplier_profile')
  }

  if (!isValidBootstrapBoundaryTextRef(model, DEV_SIDE_CAR_MODEL_MAX_LENGTH)) {
    throw new Error('dev_buyer_bootstrap_invalid_supplier_profile')
  }

  const encryptedCredentialRef = buildDeterministicCredentialRef(connectorAccountRef)
  if (!isValidBootstrapBoundaryTextRef(encryptedCredentialRef, DEV_SIDE_CAR_ENCRYPTED_CREDENTIAL_REF_MAX_LENGTH)) {
    throw new Error('dev_buyer_bootstrap_invalid_supplier_profile')
  }

  return Object.freeze({
    connectorAccountRef,
    encryptedCredentialRef,
    model,
  })
}

function isValidBootstrapBoundaryTextRef(value: string, maxLength: number): boolean {
  if (value.length === 0 || value.length > maxLength) {
    return false
  }

  return !DISALLOWED_BOUNDARY_CHARACTER_PATTERN.test(value)
}

function buildDeterministicCredentialRef(connectorAccountRef: string): string {
  const digest = createHash('sha256').update(connectorAccountRef, 'utf8').digest('base64url')
  return `kms://dev-supplier-bootstrap-${digest}`
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isDevBuyerBootstrapAllowed(request)) {
    return createDevBuyerBootstrapResponse({ error: 'not_found' }, 404)
  }

  let pool: ReturnType<typeof createDatabasePool> | null = null

  try {
    const config = loadConfig()
    pool = createDatabasePool(config.databaseUrl)

    const supplierProfile = resolveDevBuyerBootstrapSupplierProfileFromEnv()
    const result = await withDatabaseClient(pool, async (client) => {
      return await bootstrapDevBuyerHarness(
        client,
        supplierProfile === null ? Object.freeze({}) : Object.freeze({ supplierProfile }),
      )
    })

    return createDevBuyerBootstrapResponse(
      Object.freeze({
        buyerApiKey: result.buyerApiKey,
        model: result.model,
      }),
      200,
    )
  } catch {
    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_auth_dev_buyer_bootstrap_unavailable',
        metadata: Object.freeze({ stage: 'request' }),
      })}\n`,
    )
    return createDevBuyerBootstrapResponse({ error: 'upstream_unavailable' }, 503)
  } finally {
    if (pool !== null) {
      await pool.end().catch(() => {
        process.stderr.write(
          `${createStructuredLog({
            level: 'warn',
            event: 'api_auth_dev_buyer_bootstrap_pool_cleanup_failed',
            metadata: Object.freeze({ stage: 'pool_end' }),
          })}\n`,
        )
      })
    }
  }
}
