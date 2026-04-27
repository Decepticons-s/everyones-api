import { describe, expect, test } from 'vitest'

import {
  assertEntriesDoNotContainExactValues,
  assertEntriesDoNotContainSubstrings,
  collectAuditEntriesByEventAndResult,
  hasExactKeys,
  hasRequiredKeys,
  isCanonicalUuidLikeString,
} from './audit-log-test-helpers'

describe('audit-log-test-helpers', () => {
  test('collectAuditEntriesByEventAndResult returns only entries matching event and metadata.result', () => {
    const matchingEntryOne = {
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'succeeded',
        requestId: '40000000-0000-0000-0000-000000000001',
      },
    }
    const matchingEntryTwo = {
      event: 'admin_manual_health_refresh',
      metadata: {
        result: 'succeeded',
        requestId: '40000000-0000-0000-0000-000000000002',
      },
    }

    const stdoutOutput = [
      JSON.stringify(matchingEntryOne),
      'non-json noise line',
      JSON.stringify(123),
      JSON.stringify('just a string'),
      JSON.stringify(true),
      JSON.stringify(null),
      JSON.stringify({ event: 'admin_manual_completion_reconcile', metadata: { result: 'succeeded' } }),
      JSON.stringify({ event: 'admin_manual_health_refresh' }),
      JSON.stringify({ event: 'admin_manual_health_refresh', metadata: null }),
      JSON.stringify({ event: 'admin_manual_health_refresh', metadata: 'not-object' }),
      JSON.stringify({ event: 'admin_manual_health_refresh', metadata: { result: 'failed' } }),
      JSON.stringify(matchingEntryTwo),
      '{"broken": true',
      '',
      '   ',
    ].join('\n')

    const result = collectAuditEntriesByEventAndResult(stdoutOutput, 'admin_manual_health_refresh', 'succeeded')

    expect(result).toEqual([matchingEntryOne, matchingEntryTwo])
  })

  test('hasExactKeys rejects extra or missing keys while hasRequiredKeys allows extras but rejects missing', () => {
    const expectedKeys = ['event', 'metadata']
    const exactMatch = { event: 'x', metadata: {} }
    const withExtra = { event: 'x', metadata: {}, extra: 'value' }
    const withMissing = { event: 'x' }

    expect(hasExactKeys(exactMatch, expectedKeys)).toBe(true)
    expect(hasExactKeys(withExtra, expectedKeys)).toBe(false)
    expect(hasExactKeys(withMissing, expectedKeys)).toBe(false)

    expect(hasRequiredKeys(exactMatch, expectedKeys)).toBe(true)
    expect(hasRequiredKeys(withExtra, expectedKeys)).toBe(true)
    expect(hasRequiredKeys(withMissing, expectedKeys)).toBe(false)
  })

  test('isCanonicalUuidLikeString accepts canonical uuid-like values and rejects non-canonical inputs', () => {
    expect(isCanonicalUuidLikeString('40000000-0000-0000-0000-000000000001')).toBe(true)

    expect(isCanonicalUuidLikeString(40000000)).toBe(false)
    expect(isCanonicalUuidLikeString(null)).toBe(false)
    expect(isCanonicalUuidLikeString(undefined)).toBe(false)
    expect(isCanonicalUuidLikeString('40000000-0000-0000-0000-00000000001')).toBe(false)
    expect(isCanonicalUuidLikeString('40000000_0000_0000_0000_000000000001')).toBe(false)
    expect(isCanonicalUuidLikeString('not-a-uuid')).toBe(false)
  })

  test('assertEntriesDoNotContainSubstrings compares case-insensitively and throws on forbidden match', () => {
    const entries = [{ message: 'Bearer-Token-Secret exposed' }]

    expect(() => {
      assertEntriesDoNotContainSubstrings(entries, ['bearer-token-secret'])
    }).toThrow()

    expect(() => {
      assertEntriesDoNotContainSubstrings([{ message: 'all clear' }], ['bearer-token-secret'])
    }).not.toThrow()
  })

  test('assertEntriesDoNotContainExactValues throws when serialized entry contains raw bait string', () => {
    const entries = [{ message: 'raw-admin-token' }]

    expect(() => {
      assertEntriesDoNotContainExactValues(entries, ['raw-admin-token'])
    }).toThrow()
  })

  test('assertEntriesDoNotContainExactValues throws when raw bait string appears inside a larger value', () => {
    const entries = [{ message: 'prefix-raw-admin-token-suffix' }]

    expect(() => {
      assertEntriesDoNotContainExactValues(entries, ['raw-admin-token'])
    }).toThrow()
  })

  test('assertEntriesDoNotContainExactValues allows case-different value when raw bait string differs', () => {
    const entries = [{ message: 'RAW-ADMIN-TOKEN' }]

    expect(() => {
      assertEntriesDoNotContainExactValues(entries, ['raw-admin-token'])
    }).not.toThrow()
  })
})
