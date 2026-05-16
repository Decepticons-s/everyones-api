import {
  GATEWAY_BUYER_API_KEY_REJECTION_CODES,
  type GatewayBuyerApiKeyRejectionCode,
  verifyGatewayBuyerApiKey,
} from '@/modules/gateway/gateway-buyer-api-key-verifier'
import { isGatewayChatCompletionsModelAllowed } from '@/modules/gateway/gateway-chat-completions-model-allowlist'

const GATEWAY_BUYER_API_KEY_INACTIVE_CODE = 'gateway_buyer_api_key_inactive'
const GATEWAY_AUTH_MODEL_NOT_ALLOWED_CODE = 'gateway_auth_model_not_allowed'

export const GATEWAY_INTERNAL_AUTH_REJECTION_CODES = Object.freeze([
  ...GATEWAY_BUYER_API_KEY_REJECTION_CODES,
  GATEWAY_BUYER_API_KEY_INACTIVE_CODE,
  GATEWAY_AUTH_MODEL_NOT_ALLOWED_CODE,
] as const)

export type GatewayInternalAuthRejectionCode = (typeof GATEWAY_INTERNAL_AUTH_REJECTION_CODES)[number]

type GatewayInternalAuthDiagnostic = Readonly<{
  code: 'gateway_internal_auth_verifier_failed'
  verifierStatus: 'threw'
}>

export type ComposeGatewayInternalAuthInput = Readonly<{
  presentedKey: unknown
  storedHash: unknown
  buyerApiKeyStatus: unknown
  model: unknown
  verifyBuyerApiKey?: typeof verifyGatewayBuyerApiKey
  emitDiagnostic?: (diagnostic: GatewayInternalAuthDiagnostic) => void
}>

type ComposeGatewayInternalAuthSuccess = Readonly<{
  ok: true
  model: string
}>

type ComposeGatewayInternalAuthFailure = Readonly<{
  ok: false
  errorCode: GatewayInternalAuthRejectionCode
}>

export type ComposeGatewayInternalAuthResult = ComposeGatewayInternalAuthSuccess | ComposeGatewayInternalAuthFailure

function isActiveBuyerApiKeyStatus(status: unknown): status is 'active' {
  if (typeof status !== 'string') {
    return false
  }

  if (status.length === 0 || status.trim().length === 0) {
    return false
  }

  if (status !== status.trim()) {
    return false
  }

  return status === 'active'
}

function normalizeAllowedModel(model: unknown): string | null {
  if (typeof model !== 'string') {
    return null
  }

  if (model.length === 0 || model.trim().length === 0) {
    return null
  }

  if (model !== model.trim()) {
    return null
  }

  if (!isGatewayChatCompletionsModelAllowed(model)) {
    return null
  }

  return model
}

function toFailure(errorCode: GatewayInternalAuthRejectionCode): ComposeGatewayInternalAuthFailure {
  return Object.freeze({ ok: false, errorCode })
}

export async function composeGatewayInternalAuth(
  input: ComposeGatewayInternalAuthInput,
): Promise<ComposeGatewayInternalAuthResult> {
  const allowedModel = normalizeAllowedModel(input.model)
  if (allowedModel === null) {
    return toFailure(GATEWAY_AUTH_MODEL_NOT_ALLOWED_CODE)
  }

  if (!isActiveBuyerApiKeyStatus(input.buyerApiKeyStatus)) {
    return toFailure(GATEWAY_BUYER_API_KEY_INACTIVE_CODE)
  }

  const verifyBuyerApiKey = input.verifyBuyerApiKey ?? verifyGatewayBuyerApiKey

  try {
    const keyVerificationResult = await verifyBuyerApiKey({
      presentedKey: input.presentedKey,
      storedHash: input.storedHash,
    })

    if (!keyVerificationResult.ok) {
      return toFailure(keyVerificationResult.errorCode)
    }

    return Object.freeze({ ok: true, model: allowedModel })
  } catch {
    const diagnostic = Object.freeze({
      code: 'gateway_internal_auth_verifier_failed',
      verifierStatus: 'threw',
    } as const)

    input.emitDiagnostic?.(diagnostic)

    const fallbackCode: GatewayBuyerApiKeyRejectionCode = 'gateway_buyer_api_key_invalid'
    return toFailure(fallbackCode)
  }
}
