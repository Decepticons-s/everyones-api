import { describe, expect, test } from 'vitest'

import { hashPassword, verifyPassword } from '@/modules/auth/password'

describe('password', () => {
  test('hashPassword returns scrypt$v1 versioned salted hash', async () => {
    const hash = await hashPassword('my-secret-password')

    expect(hash.startsWith('scrypt$v1$')).toBe(true)

    const parts = hash.split('$')

    expect(parts).toHaveLength(5)
    expect(parts[2]).toBe('N=16384,r=8,p=1,dkLen=64')
    expect(parts[3]).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(parts[4]).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('hashPassword does not include plaintext in output', async () => {
    const plaintext = 'my-secret-password'
    const hash = await hashPassword(plaintext)

    expect(hash.includes(plaintext)).toBe(false)
  })

  test('hashPassword produces different salts on repeated calls', async () => {
    const plaintext = 'same-password'
    const hash1 = await hashPassword(plaintext)
    const hash2 = await hashPassword(plaintext)

    expect(hash1).not.toBe(hash2)
  })

  test('verifyPassword returns true for correct plaintext', async () => {
    const plaintext = 'correct-horse-battery-staple'
    const hash = await hashPassword(plaintext)

    await expect(verifyPassword(plaintext, hash)).resolves.toBe(true)
  })

  test('verifyPassword returns false for wrong plaintext', async () => {
    const hash = await hashPassword('correct-password')

    await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false)
  })

  test('verifyPassword returns false for empty inputs', async () => {
    const hash = await hashPassword('valid-password')

    await expect(verifyPassword('', hash)).resolves.toBe(false)
    await expect(verifyPassword('valid-password', '')).resolves.toBe(false)
  })

  test('verifyPassword returns false for malformed hash formats', async () => {
    const validKey = 'some-password'

    await expect(verifyPassword(validKey, 'not-a-hash')).resolves.toBe(false)
    await expect(verifyPassword(validKey, 'scrypt$v1$only-three-parts')).resolves.toBe(false)
    await expect(verifyPassword(validKey, 'scrypt$v2$N=16384,r=8,p=1,dkLen=64$abc$def')).resolves.toBe(false)
    await expect(verifyPassword(validKey, 'scrypt$v1$N=bad,r=8,p=1,dkLen=64$abc$def')).resolves.toBe(false)
    await expect(verifyPassword(validKey, 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$%%%$%%%')).resolves.toBe(false)
  })

  test('verifyPassword returns false for hash with mismatched derived key length', async () => {
    const malformedHash = 'scrypt$v1$N=16384,r=8,p=1,dkLen=64$YWJjZGVmZ2hpamtsbW5vcA$YQ'

    await expect(verifyPassword('any-password', malformedHash)).resolves.toBe(false)
  })
})
