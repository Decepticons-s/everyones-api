import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const KEY_RANDOM_BYTES = 24
const SALT_RANDOM_BYTES = 16
const SALT_ENCODED_LENGTH = 22
const DERIVED_KEY_BYTES = 64
const DISPLAY_SEGMENT_LENGTH = 8
const SCRYPT_PREFIX = 'scrypt'
const SCRYPT_VERSION = 'v1'
const SCRYPT_COST = 16384
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const SCRYPT_PARAMS = `N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELIZATION},dkLen=${DERIVED_KEY_BYTES}`

export const BUYER_API_KEY_ID_PREFIX = 'eak_'

export type BuyerApiKeyMaterial = Readonly<{
  plaintextKey: string
  prefix: string
  hash: string
}>

export async function createBuyerApiKeyMaterial(): Promise<BuyerApiKeyMaterial> {
  const plaintextKey = `${BUYER_API_KEY_ID_PREFIX}${randomBytes(KEY_RANDOM_BYTES).toString('base64url')}`
  const prefix = createBuyerApiKeyDisplayPrefix(plaintextKey)
  const hash = await hashBuyerApiKey(plaintextKey)

  return Object.freeze({
    plaintextKey,
    prefix,
    hash,
  })
}

export function createBuyerApiKeyDisplayPrefix(plaintextKey: string): string {
  if (typeof plaintextKey !== 'string') {
    return BUYER_API_KEY_ID_PREFIX
  }

  if (!plaintextKey.startsWith(BUYER_API_KEY_ID_PREFIX)) {
    return BUYER_API_KEY_ID_PREFIX
  }

  const suffix = plaintextKey.slice(BUYER_API_KEY_ID_PREFIX.length, BUYER_API_KEY_ID_PREFIX.length + DISPLAY_SEGMENT_LENGTH)

  if (suffix.length === 0) {
    return BUYER_API_KEY_ID_PREFIX
  }

  return `${BUYER_API_KEY_ID_PREFIX}${suffix}`
}

export async function verifyBuyerApiKey(plaintextKey: string, storedHash: string): Promise<boolean> {
  if (typeof plaintextKey !== 'string' || plaintextKey.length === 0) {
    return false
  }

  if (typeof storedHash !== 'string' || storedHash.length === 0) {
    return false
  }

  const parsedHash = parseBuyerApiKeyHash(storedHash)

  if (parsedHash === null) {
    return false
  }

  const { salt, expectedDerivedKey } = parsedHash

  if (expectedDerivedKey.length !== DERIVED_KEY_BYTES) {
    return false
  }

  try {
    const actualDerivedKey = await deriveBuyerApiKey(plaintextKey, salt)

    if (actualDerivedKey.length !== expectedDerivedKey.length) {
      return false
    }

    return timingSafeEqual(actualDerivedKey, expectedDerivedKey)
  } catch {
    return false
  }
}

async function hashBuyerApiKey(plaintextKey: string): Promise<string> {
  const salt = randomBytes(SALT_RANDOM_BYTES).toString('base64url')
  const derivedKey = await deriveBuyerApiKey(plaintextKey, salt)

  return `${SCRYPT_PREFIX}$${SCRYPT_VERSION}$${SCRYPT_PARAMS}$${salt}$${derivedKey.toString('base64url')}`
}

async function deriveBuyerApiKey(plaintextKey: string, salt: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      plaintextKey,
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

function parseBuyerApiKeyHash(
  storedHash: string,
): Readonly<{
  salt: string
  expectedDerivedKey: Buffer
}> | null {
  const parts = storedHash.split('$')

  if (parts.length !== 5) {
    return null
  }

  const [prefix, version, params, salt, encodedDerivedKey] = parts

  if (prefix !== SCRYPT_PREFIX || version !== SCRYPT_VERSION || params !== SCRYPT_PARAMS || !isValidEncodedSalt(salt)) {
    return null
  }

  const expectedDerivedKey = parseBase64Url(encodedDerivedKey)

  if (expectedDerivedKey === null) {
    return null
  }

  return Object.freeze({
    salt,
    expectedDerivedKey,
  })
}

function parseBase64Url(value: string): Buffer | null {
  if (value.length === 0) {
    return null
  }

  const base64UrlPattern = /^[A-Za-z0-9_-]+$/

  if (!base64UrlPattern.test(value)) {
    return null
  }

  try {
    return Buffer.from(value, 'base64url')
  } catch {
    return null
  }
}

function isValidEncodedSalt(salt: string): boolean {
  if (salt.length !== SALT_ENCODED_LENGTH) {
    return false
  }

  const base64UrlPattern = /^[A-Za-z0-9_-]+$/
  return base64UrlPattern.test(salt)
}
