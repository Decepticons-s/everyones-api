import { describe, expect, test } from 'vitest'

import {
  BUYER_API_KEY_ID_PREFIX,
  createBuyerApiKeyDisplayPrefix,
  createBuyerApiKeyMaterial,
  verifyBuyerApiKey,
} from '@/modules/buyer-keys/buyer-api-key-primitives'

describe('buyer API key primitives', () => {
  test('creates frozen key material with plaintext, display prefix, and versioned salted hash', async () => {
    const materialPromise = createBuyerApiKeyMaterial()

    expect(materialPromise).toBeInstanceOf(Promise)

    const material = await materialPromise

    expect(Object.isFrozen(material)).toBe(true)
    expect(material.plaintextKey.startsWith(BUYER_API_KEY_ID_PREFIX)).toBe(true)
    expect(material.prefix).toBe(createBuyerApiKeyDisplayPrefix(material.plaintextKey))
    expect(material.hash.startsWith('scrypt$v1$')).toBe(true)

    const parts = material.hash.split('$')

    expect(parts).toHaveLength(5)
    expect(parts[2]).toBe('N=16384,r=8,p=1,dkLen=64')
    expect(parts[3]).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(parts[4]).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(material.prefix.includes(material.plaintextKey)).toBe(false)
    expect(material.hash.includes(material.plaintextKey)).toBe(false)
  })

  test('verifies a correct plaintext key against stored hash', async () => {
    const material = await createBuyerApiKeyMaterial()

    await expect(verifyBuyerApiKey(material.plaintextKey, material.hash)).resolves.toBe(true)
  })

  test('rejects malformed inputs safely', async () => {
    await expect(verifyBuyerApiKey('', 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$a$b')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', '')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'invalid-format')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'scrypt$v1$only-three-parts')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$%%%$%%%')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'scrypt$v2$N=16384,r=8,p=1,dkLen=64$a$b')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'scrypt$v1$N=bad,r=8,p=1,dkLen=64$a$b')).resolves.toBe(false)
    await expect(verifyBuyerApiKey('eak_abc', 'scrypt$v1$N=16384,r=8,p=1,dkLen=63$a$b')).resolves.toBe(false)
  })

  test('returns false for non-matching key', async () => {
    const material = await createBuyerApiKeyMaterial()

    await expect(verifyBuyerApiKey(`${material.plaintextKey}_x`, material.hash)).resolves.toBe(false)
  })

  test('returns false and does not reject when tampered hash has invalid decoded key length', async () => {
    const malformedLengthHash = 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$YWJjZGVmZ2hpamtsbW5vcA$YQ'

    await expect(verifyBuyerApiKey('eak_example', malformedLengthHash)).resolves.toBe(false)
  })

  test('returns false and does not reject when tampered hash contains oversized salt', async () => {
    const oversizedSalt = 'A'.repeat(23)
    const tamperedHash = `scrypt$v1$N=16384,r=8,p=1,dkLen=64$${oversizedSalt}$YQ`

    await expect(verifyBuyerApiKey('eak_example', tamperedHash)).resolves.toBe(false)
  })

  test('returns false and does not reject when tampered hash contains invalid salt characters', async () => {
    const invalidSalt = 'abc+defghijklmnopqrstu'
    const tamperedHash = `scrypt$v1$N=16384,r=8,p=1,dkLen=64$${invalidSalt}$YQ`

    await expect(verifyBuyerApiKey('eak_example', tamperedHash)).resolves.toBe(false)
  })

  test('creates stable display prefixes', () => {
    const key = 'eak_ABCDEFGHIJKLMNOPQRSTUVWXYZ'

    expect(createBuyerApiKeyDisplayPrefix(key)).toBe('eak_ABCDEFGH')
    expect(createBuyerApiKeyDisplayPrefix('')).toBe(BUYER_API_KEY_ID_PREFIX)
  })
})
