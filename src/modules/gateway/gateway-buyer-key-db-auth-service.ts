import { createBuyerApiKeyDisplayPrefix } from '@/modules/buyer-keys/buyer-api-key-primitives'
import type { BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import {
  composeGatewayInternalAuth,
  type ComposeGatewayInternalAuthResult,
} from '@/modules/gateway/gateway-internal-auth-composer'

export const GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE = 'gateway_buyer_key_auth_rejected'

const GATEWAY_BUYER_KEY_PREFIX_DERIVATION_FAILED_DIAGNOSTIC_CODE = 'gateway_buyer_key_prefix_derivation_failed'
const GATEWAY_BUYER_KEY_DB_LOOKUP_FAILED_DIAGNOSTIC_CODE = 'gateway_buyer_key_db_lookup_failed'
const GATEWAY_BUYER_KEY_INTERNAL_AUTH_FAILED_DIAGNOSTIC_CODE = 'gateway_buyer_key_internal_auth_failed'
const BUYER_API_KEY_PREFIX = 'eak_'
const MAX_PRESENTED_KEY_LENGTH = 256
const MAX_MODEL_LENGTH = 128
const MODEL_NAME_PATTERN = /^[A-Za-z0-9._-]+$/
const PRESENTED_KEY_PATTERN = /^eak_[A-Za-z0-9_-]+$/

type GatewayBuyerKeyDbAuthDiagnosticCode =
  | typeof GATEWAY_BUYER_KEY_PREFIX_DERIVATION_FAILED_DIAGNOSTIC_CODE
  | typeof GATEWAY_BUYER_KEY_DB_LOOKUP_FAILED_DIAGNOSTIC_CODE
  | typeof GATEWAY_BUYER_KEY_INTERNAL_AUTH_FAILED_DIAGNOSTIC_CODE

type GatewayBuyerKeyDbAuthDiagnosticContext = Readonly<{ code: GatewayBuyerKeyDbAuthDiagnosticCode }>

export type GatewayBuyerKeyDbAuthComposeInput = Parameters<typeof composeGatewayInternalAuth>[0]
export type GatewayBuyerKeyDbAuthComposeResult = ComposeGatewayInternalAuthResult

type GatewayBuyerKeyDbAuthServiceInput = Readonly<{
  buyerApiKeyRepository: BuyerApiKeyRepository
  composeInternalAuth?: (input: GatewayBuyerKeyDbAuthComposeInput) => Promise<GatewayBuyerKeyDbAuthComposeResult>
  createDisplayPrefix?: (presentedKey: string) => string
  reportAuthenticationError?: (
    diagnostic: GatewayBuyerKeyDbAuthDiagnosticContext,
    context: GatewayBuyerKeyDbAuthDiagnosticContext,
  ) => void
  reportAuthenticationReporterFailure?: (
    diagnostic: GatewayBuyerKeyDbAuthDiagnosticContext,
    context: GatewayBuyerKeyDbAuthDiagnosticContext,
  ) => void
}>

type GatewayBuyerKeyDbAuthRequest = Readonly<{
  presentedKey: unknown
  model: unknown
}>

type GatewayBuyerKeyDbAuthSuccess = Readonly<{
  ok: true
  model: string
  buyerApiKeyId: string
  buyerUserId: string
  selectedTier: string
}>

type GatewayBuyerKeyDbAuthFailure = Readonly<{
  ok: false
  errorCode: typeof GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE
}>

export type GatewayBuyerKeyDbAuthResult = GatewayBuyerKeyDbAuthSuccess | GatewayBuyerKeyDbAuthFailure

export type GatewayBuyerKeyDbAuthService = Readonly<{
  authenticate: (request: unknown) => Promise<GatewayBuyerKeyDbAuthResult>
}>

function createGenericRejection(): GatewayBuyerKeyDbAuthFailure {
  return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE })
}

function isNonEmptyTrimmedString(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  if (value.length === 0 || value.trim().length === 0) {
    return false
  }

  return value === value.trim()
}

function isGatewayBuyerKeyDbAuthRequest(value: unknown): value is GatewayBuyerKeyDbAuthRequest {
  return typeof value === 'object' && value !== null
}

function isReasonablePresentedKey(value: unknown): value is string {
  if (!isNonEmptyTrimmedString(value)) {
    return false
  }

  if (!value.startsWith(BUYER_API_KEY_PREFIX)) {
    return false
  }

  if (value.length > MAX_PRESENTED_KEY_LENGTH) {
    return false
  }

  return PRESENTED_KEY_PATTERN.test(value)
}

function isReasonableModel(value: unknown): value is string {
  if (!isNonEmptyTrimmedString(value)) {
    return false
  }

  if (value.length > MAX_MODEL_LENGTH) {
    return false
  }

  return MODEL_NAME_PATTERN.test(value)
}

function safelyExtractRequestFields(
  request: GatewayBuyerKeyDbAuthRequest,
): Readonly<{ presentedKey: unknown; model: unknown }> | null {
  try {
    const presentedKey = request.presentedKey
    const model = request.model

    return Object.freeze({ presentedKey, model })
  } catch {
    return null
  }
}

function reportAuthenticationErrorSafely(
  reportAuthenticationError: GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationError'],
  reportAuthenticationReporterFailure: GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationReporterFailure'],
  code: GatewayBuyerKeyDbAuthDiagnosticCode,
): void {
  if (!reportAuthenticationError) {
    return
  }

  const diagnostic = Object.freeze({ code })

  try {
    reportAuthenticationError(diagnostic, diagnostic)
  } catch {
    if (!reportAuthenticationReporterFailure) {
      return
    }

    try {
      reportAuthenticationReporterFailure(diagnostic, diagnostic)
    } catch {
      return
    }
  }
}

export function createGatewayBuyerKeyDbAuthService(
  input: GatewayBuyerKeyDbAuthServiceInput,
): GatewayBuyerKeyDbAuthService {
  const composeInternalAuth = input.composeInternalAuth ?? composeGatewayInternalAuth
  const createDisplayPrefix = input.createDisplayPrefix ?? createBuyerApiKeyDisplayPrefix

  return Object.freeze({
    authenticate: async (request) => {
      if (!isGatewayBuyerKeyDbAuthRequest(request)) {
        return createGenericRejection()
      }

      const extractedRequestFields = safelyExtractRequestFields(request)

      if (extractedRequestFields === null) {
        return createGenericRejection()
      }

      const { presentedKey, model } = extractedRequestFields

      if (!isReasonablePresentedKey(presentedKey)) {
        return createGenericRejection()
      }

      if (!isReasonableModel(model)) {
        return createGenericRejection()
      }

      let keyPrefix: string

      try {
        keyPrefix = createDisplayPrefix(presentedKey)
      } catch {
        reportAuthenticationErrorSafely(
          input.reportAuthenticationError,
          input.reportAuthenticationReporterFailure,
          GATEWAY_BUYER_KEY_PREFIX_DERIVATION_FAILED_DIAGNOSTIC_CODE,
        )
        return createGenericRejection()
      }

      let verificationRecord

      try {
        verificationRecord = await input.buyerApiKeyRepository.findActiveForVerificationByPrefix(keyPrefix)
      } catch {
        reportAuthenticationErrorSafely(
          input.reportAuthenticationError,
          input.reportAuthenticationReporterFailure,
          GATEWAY_BUYER_KEY_DB_LOOKUP_FAILED_DIAGNOSTIC_CODE,
        )
        return createGenericRejection()
      }

      if (!verificationRecord) {
        return createGenericRejection()
      }

      let internalAuthResult: ComposeGatewayInternalAuthResult

      try {
        internalAuthResult = await composeInternalAuth({
          presentedKey,
          storedHash: verificationRecord.keyHash,
          buyerApiKeyStatus: verificationRecord.status,
          model,
        })
      } catch {
        reportAuthenticationErrorSafely(
          input.reportAuthenticationError,
          input.reportAuthenticationReporterFailure,
          GATEWAY_BUYER_KEY_INTERNAL_AUTH_FAILED_DIAGNOSTIC_CODE,
        )
        return createGenericRejection()
      }

      if (!internalAuthResult.ok) {
        return createGenericRejection()
      }

      return Object.freeze({
        ok: true,
        model: internalAuthResult.model,
        buyerApiKeyId: verificationRecord.id,
        buyerUserId: verificationRecord.buyerUserId,
        selectedTier: verificationRecord.selectedTier,
      })
    },
  })
}
