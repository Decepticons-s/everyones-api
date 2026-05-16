import {
  BUYER_API_KEY_ID_PREFIX,
  verifyBuyerApiKey,
} from '@/modules/buyer-keys/buyer-api-key-primitives'

const GATEWAY_BUYER_API_KEY_MISSING_CODE = 'gateway_buyer_api_key_missing'
const GATEWAY_BUYER_API_KEY_MALFORMED_CODE = 'gateway_buyer_api_key_malformed'
const GATEWAY_BUYER_API_KEY_HASH_MISSING_CODE = 'gateway_buyer_api_key_hash_missing'
const GATEWAY_BUYER_API_KEY_INVALID_CODE = 'gateway_buyer_api_key_invalid'

export const GATEWAY_BUYER_API_KEY_REJECTION_CODES = Object.freeze([
  GATEWAY_BUYER_API_KEY_MISSING_CODE,
  GATEWAY_BUYER_API_KEY_MALFORMED_CODE,
  GATEWAY_BUYER_API_KEY_HASH_MISSING_CODE,
  GATEWAY_BUYER_API_KEY_INVALID_CODE,
] as const)

export type GatewayBuyerApiKeyRejectionCode = (typeof GATEWAY_BUYER_API_KEY_REJECTION_CODES)[number]

export type VerifyGatewayBuyerApiKeyInput = Readonly<{
  presentedKey: unknown
  storedHash: unknown
}>

export type VerifyGatewayBuyerApiKeyResult = Readonly<{ ok: true }> | Readonly<{ ok: false; errorCode: GatewayBuyerApiKeyRejectionCode }>

export async function verifyGatewayBuyerApiKey(
  input: VerifyGatewayBuyerApiKeyInput,
): Promise<VerifyGatewayBuyerApiKeyResult> {
  if (input.presentedKey === null || input.presentedKey === undefined) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_MISSING_CODE })
  }

  if (typeof input.presentedKey !== 'string') {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_MALFORMED_CODE })
  }

  if (input.presentedKey.length === 0 || input.presentedKey.trim().length === 0) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_MISSING_CODE })
  }

  if (input.presentedKey !== input.presentedKey.trim()) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_MALFORMED_CODE })
  }

  if (!input.presentedKey.startsWith(BUYER_API_KEY_ID_PREFIX) || input.presentedKey.length === BUYER_API_KEY_ID_PREFIX.length) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_MALFORMED_CODE })
  }

  if (typeof input.storedHash !== 'string') {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_HASH_MISSING_CODE })
  }

  if (input.storedHash.length === 0 || input.storedHash.trim().length === 0) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_HASH_MISSING_CODE })
  }

  if (input.storedHash !== input.storedHash.trim()) {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_HASH_MISSING_CODE })
  }

  try {
    const isValid = await verifyBuyerApiKey(input.presentedKey, input.storedHash)

    if (!isValid) {
      return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_INVALID_CODE })
    }

    return Object.freeze({ ok: true })
  } catch {
    return Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_API_KEY_INVALID_CODE })
  }
}
