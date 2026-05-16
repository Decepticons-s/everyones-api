import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const SCRYPT_PREFIX = 'scrypt'
const SCRYPT_VERSION = 'v1'
const SCRYPT_COST = 16384
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const DERIVED_KEY_BYTES = 64
const SALT_RANDOM_BYTES = 16
const SCRYPT_PARAMS = `N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELIZATION},dkLen=${DERIVED_KEY_BYTES}`

export async function hashPassword(plaintext: string): Promise<string> {
  const salt = randomBytes(SALT_RANDOM_BYTES).toString('base64url')
  const derivedKey = await deriveKey(plaintext, salt)

  return `${SCRYPT_PREFIX}$${SCRYPT_VERSION}$${SCRYPT_PARAMS}$${salt}$${derivedKey.toString('base64url')}`
}

export async function verifyPassword(plaintext: string, storedHash: string): Promise<boolean> {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    return false
  }

  if (typeof storedHash !== 'string' || storedHash.length === 0) {
    return false
  }

  const parsed = parsePasswordHash(storedHash)

  if (parsed === null) {
    return false
  }

  const { salt, expectedDerivedKey } = parsed

  if (expectedDerivedKey.length !== DERIVED_KEY_BYTES) {
    return false
  }

  try {
    const actualDerivedKey = await deriveKey(plaintext, salt)

    if (actualDerivedKey.length !== expectedDerivedKey.length) {
      return false
    }

    return timingSafeEqual(actualDerivedKey, expectedDerivedKey)
  } catch {
    return false
  }
}

async function deriveKey(plaintext: string, salt: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      plaintext,
      salt,
      DERIVED_KEY_BYTES,
      {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
      },
      (error, derivedKey) => {
        if (error) {
          reject(error)
          return
        }

        if (!Buffer.isBuffer(derivedKey)) {
          reject(new TypeError('scrypt produced non-buffer output'))
          return
        }

        resolve(derivedKey)
      },
    )
  })
}

function parsePasswordHash(
  storedHash: string,
): Readonly<{ salt: string; expectedDerivedKey: Buffer }> | null {
  const parts = storedHash.split('$')

  if (parts.length !== 5) {
    return null
  }

  const [prefix, version, params, salt, encodedDerivedKey] = parts

  if (prefix !== SCRYPT_PREFIX || version !== SCRYPT_VERSION || params !== SCRYPT_PARAMS) {
    return null
  }

  if (!salt || salt.length === 0) {
    return null
  }

  const base64UrlPattern = /^[A-Za-z0-9_-]+$/

  if (!base64UrlPattern.test(salt) || !encodedDerivedKey || !base64UrlPattern.test(encodedDerivedKey)) {
    return null
  }

  try {
    const expectedDerivedKey = Buffer.from(encodedDerivedKey, 'base64url')

    return Object.freeze({ salt, expectedDerivedKey })
  } catch {
    return null
  }
}
