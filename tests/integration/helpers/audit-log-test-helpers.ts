import { expect } from 'vitest'

const CANONICAL_UUID_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isObjectRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null
}

export const hasExactKeys = (value: Record<string, unknown>, expectedKeys: ReadonlyArray<string>): boolean => {
  const actualKeys = Object.keys(value)
  return actualKeys.length === expectedKeys.length && actualKeys.every((key) => expectedKeys.includes(key))
}

export const hasRequiredKeys = (value: Record<string, unknown>, requiredKeys: ReadonlyArray<string>): boolean => {
  return requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

export const isCanonicalUuidLikeString = (value: unknown): value is string => {
  return typeof value === 'string' && CANONICAL_UUID_LIKE_REGEX.test(value)
}

export const collectAuditEntriesByEventAndResult = (
  stdoutOutput: string,
  expectedEvent: string,
  expectedResult: string,
): ReadonlyArray<unknown> => {
  return stdoutOutput
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap((line) => {
      try {
        const parsed: unknown = JSON.parse(line)

        if (!isObjectRecord(parsed)) {
          return []
        }

        if (parsed.event !== expectedEvent) {
          return []
        }

        if (!isObjectRecord(parsed.metadata)) {
          return []
        }

        return parsed.metadata.result === expectedResult ? [parsed] : []
      } catch {
        return []
      }
    })
}

export const assertEntriesDoNotContainSubstrings = (
  entries: ReadonlyArray<unknown>,
  forbiddenSubstrings: ReadonlyArray<string>,
): void => {
  const normalizedEntries = entries.map((entry) => JSON.stringify(entry).toLowerCase())

  for (const normalizedEntry of normalizedEntries) {
    for (const forbiddenSubstring of forbiddenSubstrings) {
      expect(normalizedEntry).not.toContain(forbiddenSubstring.toLowerCase())
    }
  }
}

export const assertEntriesDoNotContainExactValues = (
  entries: ReadonlyArray<unknown>,
  forbiddenValues: ReadonlyArray<string>,
): void => {
  const serializedEntries = entries.map((entry) => JSON.stringify(entry))

  for (const serializedEntry of serializedEntries) {
    for (const forbiddenValue of forbiddenValues) {
      expect(serializedEntry).not.toContain(forbiddenValue)
    }
  }
}
