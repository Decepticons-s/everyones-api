import { describe, expect, test } from 'vitest'

import {
  GATEWAY_BUYER_API_KEY_REJECTION_CODES,
  verifyGatewayBuyerApiKey,
} from '@/modules/gateway/gateway-buyer-api-key-verifier'
import {
  BUYER_API_KEY_ID_PREFIX,
  createBuyerApiKeyMaterial,
} from '@/modules/buyer-keys/buyer-api-key-primitives'

describe('gateway buyer API key verifier', () => {
  test('exports frozen finite unique string-only rejection codes', () => {
    expect(Object.isFrozen(GATEWAY_BUYER_API_KEY_REJECTION_CODES)).toBe(true)
    expect(GATEWAY_BUYER_API_KEY_REJECTION_CODES).toEqual([
      'gateway_buyer_api_key_missing',
      'gateway_buyer_api_key_malformed',
      'gateway_buyer_api_key_hash_missing',
      'gateway_buyer_api_key_invalid',
    ])

    expect(Number.isFinite(GATEWAY_BUYER_API_KEY_REJECTION_CODES.length)).toBe(true)
    expect(GATEWAY_BUYER_API_KEY_REJECTION_CODES.length).toBeGreaterThan(0)

    const uniqueCodes = new Set(GATEWAY_BUYER_API_KEY_REJECTION_CODES)
    expect(uniqueCodes.size).toBe(GATEWAY_BUYER_API_KEY_REJECTION_CODES.length)

    for (const code of GATEWAY_BUYER_API_KEY_REJECTION_CODES) {
      expect(typeof code).toBe('string')
      expect(code.length).toBeGreaterThan(0)
    }
  })

  test('returns frozen ok true for valid generated key and matching hash', async () => {
    const material = await createBuyerApiKeyMaterial()

    const result = await verifyGatewayBuyerApiKey({
      presentedKey: material.plaintextKey,
      storedHash: material.hash,
    })

    expect(result).toEqual({ ok: true })
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns missing for undefined, null, empty, or blank presented key', async () => {
    await expect(verifyGatewayBuyerApiKey({ presentedKey: undefined, storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: null, storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: '', storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: '   ', storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_missing',
    })
  })

  test('returns malformed for non-string/prefix-missing/trim-drift presented key', async () => {
    await expect(verifyGatewayBuyerApiKey({ presentedKey: 123, storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_malformed',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: `${BUYER_API_KEY_ID_PREFIX}abc `, storedHash: 'hash' })).resolves
      .toEqual({
        ok: false,
        errorCode: 'gateway_buyer_api_key_malformed',
      })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: 'abc', storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_malformed',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: BUYER_API_KEY_ID_PREFIX, storedHash: 'hash' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_malformed',
    })
  })

  test('returns hash_missing for missing/blank/non-string/trim-drift hash', async () => {
    const key = `${BUYER_API_KEY_ID_PREFIX}abc123`

    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: undefined })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: null })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: '' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: '   ' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: 123 })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
    await expect(verifyGatewayBuyerApiKey({ presentedKey: key, storedHash: ' hash ' })).resolves.toEqual({
      ok: false,
      errorCode: 'gateway_buyer_api_key_hash_missing',
    })
  })

  test('returns invalid for wrong key and tampered hash', async () => {
    const material = await createBuyerApiKeyMaterial()

    await expect(
      verifyGatewayBuyerApiKey({
        presentedKey: `${material.plaintextKey}x`,
        storedHash: material.hash,
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })

    const tamperedHash = `${material.hash}x`

    await expect(
      verifyGatewayBuyerApiKey({
        presentedKey: material.plaintextKey,
        storedHash: tamperedHash,
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })
  })
})
