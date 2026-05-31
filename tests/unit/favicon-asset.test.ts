import { readFile } from 'node:fs/promises'

import { describe, expect, test } from 'vitest'

describe('favicon asset', () => {
  test('serves a valid ICO file from public assets', async () => {
    const favicon = await readFile('public/favicon.ico')

    expect(favicon.subarray(0, 6)).toEqual(Buffer.from([0, 0, 1, 0, 1, 0]))
    expect(favicon.length).toBeGreaterThan(22)
  })
})
