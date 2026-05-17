import { describe, expect, test, vi } from 'vitest'

import {
  GATEWAY_INTERNAL_AUTH_REJECTION_CODES,
  composeGatewayInternalAuth,
} from '@/modules/gateway/gateway-internal-auth-composer'
import { GATEWAY_BUYER_API_KEY_REJECTION_CODES } from '@/modules/gateway/gateway-buyer-api-key-verifier'
import { createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'

describe('gateway internal auth composer', () => {
  test('exports frozen finite unique string-only rejection codes including buyer verifier codes', () => {
    expect(Object.isFrozen(GATEWAY_INTERNAL_AUTH_REJECTION_CODES)).toBe(true)
    expect(Number.isFinite(GATEWAY_INTERNAL_AUTH_REJECTION_CODES.length)).toBe(true)
    expect(GATEWAY_INTERNAL_AUTH_REJECTION_CODES.length).toBeGreaterThan(0)

    const uniqueCodes = new Set(GATEWAY_INTERNAL_AUTH_REJECTION_CODES)
    expect(uniqueCodes.size).toBe(GATEWAY_INTERNAL_AUTH_REJECTION_CODES.length)

    for (const code of GATEWAY_INTERNAL_AUTH_REJECTION_CODES) {
      expect(typeof code).toBe('string')
      expect(code.length).toBeGreaterThan(0)
    }

    for (const buyerCode of GATEWAY_BUYER_API_KEY_REJECTION_CODES) {
      expect(GATEWAY_INTERNAL_AUTH_REJECTION_CODES).toContain(buyerCode)
    }

    expect(GATEWAY_INTERNAL_AUTH_REJECTION_CODES).toContain('gateway_buyer_api_key_inactive')
  })

  test('returns frozen ok true for valid generated key, active status, and allowed model', async () => {
    const material = await createBuyerApiKeyMaterial()

    const result = await composeGatewayInternalAuth({
      presentedKey: material.plaintextKey,
      storedHash: material.hash,
      buyerApiKeyStatus: 'active',
      model: 'gpt-5.3-codex',
    })

    expect(result).toEqual({ ok: true, model: 'gpt-5.3-codex' })
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('propagates finite verifier rejection code for missing, malformed, and wrong key', async () => {
    await expect(
      composeGatewayInternalAuth({
        presentedKey: undefined,
        storedHash: 'hash',
        buyerApiKeyStatus: 'active',
        model: 'gpt-5.3-codex',
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_missing' })

    await expect(
      composeGatewayInternalAuth({
        presentedKey: 123,
        storedHash: 'hash',
        buyerApiKeyStatus: 'active',
        model: 'gpt-5.3-codex',
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_malformed' })

    const material = await createBuyerApiKeyMaterial()

    await expect(
      composeGatewayInternalAuth({
        presentedKey: `${material.plaintextKey}x`,
        storedHash: material.hash,
        buyerApiKeyStatus: 'active',
        model: 'gpt-5.3-codex',
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })
  })

  test('returns inactive for revoked/disabled/inactive/non-string/blank/trim-drift status', async () => {
    const material = await createBuyerApiKeyMaterial()

    const statuses: ReadonlyArray<unknown> = ['inactive', 'revoked', 'disabled', undefined, null, 123, '', '   ', ' active']

    for (const status of statuses) {
      await expect(
        composeGatewayInternalAuth({
          presentedKey: material.plaintextKey,
          storedHash: material.hash,
          buyerApiKeyStatus: status,
          model: 'gpt-5.3-codex',
        }),
      ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_inactive' })
    }
  })

  test('returns invalid for missing/non-string/blank/trim-drift model', async () => {
    const material = await createBuyerApiKeyMaterial()

    const models: ReadonlyArray<unknown> = [undefined, null, 123, '', '   ', 'gpt-5.3-codex ']

    for (const model of models) {
      await expect(
        composeGatewayInternalAuth({
          presentedKey: material.plaintextKey,
          storedHash: material.hash,
          buyerApiKeyStatus: 'active',
          model,
        }),
      ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })
    }
  })

  test('accepts any valid model string (model passes through)', async () => {
    const material = await createBuyerApiKeyMaterial()

    await expect(
      composeGatewayInternalAuth({
        presentedKey: material.plaintextKey,
        storedHash: material.hash,
        buyerApiKeyStatus: 'active',
        model: 'gpt-4o',
      }),
    ).resolves.toEqual({ ok: true, model: 'gpt-4o' })
  })

  test('returns invalid for tampered hash', async () => {
    const material = await createBuyerApiKeyMaterial()

    await expect(
      composeGatewayInternalAuth({
        presentedKey: material.plaintextKey,
        storedHash: `${material.hash}x`,
        buyerApiKeyStatus: 'active',
        model: 'gpt-5.3-codex',
      }),
    ).resolves.toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })
  })

  test('emits one frozen safe diagnostic and still returns invalid when verifier throws', async () => {
    const material = await createBuyerApiKeyMaterial()
    const emitDiagnostic = vi.fn()

    const result = await composeGatewayInternalAuth({
      presentedKey: material.plaintextKey,
      storedHash: material.hash,
      buyerApiKeyStatus: 'active',
      model: 'gpt-5.3-codex',
      verifyBuyerApiKey: async () => {
        throw new Error('sensitive verifier failure message')
      },
      emitDiagnostic,
    })

    expect(result).toEqual({ ok: false, errorCode: 'gateway_buyer_api_key_invalid' })

    expect(emitDiagnostic).toHaveBeenCalledTimes(1)
    expect(emitDiagnostic).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_internal_auth_verifier_failed', verifierStatus: 'threw' }),
    )

    const [diagnostic] = emitDiagnostic.mock.calls[0]
    expect(Object.isFrozen(diagnostic)).toBe(true)
    expect(diagnostic).not.toHaveProperty('presentedKey')
    expect(diagnostic).not.toHaveProperty('storedHash')
    expect(diagnostic).not.toHaveProperty('error')
    expect(diagnostic).not.toHaveProperty('message')
  })
})
