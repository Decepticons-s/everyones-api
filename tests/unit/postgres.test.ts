import { describe, expect, test, vi } from 'vitest'

import { withDatabaseClient } from '@/modules/database/postgres'

describe('database client adapter', () => {
  test('provides immutable rows-only query result and releases clients', async () => {
    const release = vi.fn()
    const query = vi.fn().mockResolvedValue({ rows: [{ value: 1 }], rowCount: 1 })
    const connect = vi.fn().mockResolvedValue({ query, release })

    const result = await withDatabaseClient({ connect } as never, async (client) => client.query('SELECT $1::int AS value', [1]))

    expect(result.rows).toEqual([{ value: 1 }])
    expect(Object.isFrozen(result)).toBe(true)
    expect(query).toHaveBeenCalledWith('SELECT $1::int AS value', [1])
    expect(release).toHaveBeenCalledOnce()
  })

  test('releases clients when callback throws', async () => {
    const release = vi.fn()
    const connect = vi.fn().mockResolvedValue({ query: vi.fn(), release })

    await expect(
      withDatabaseClient({ connect } as never, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    expect(release).toHaveBeenCalledOnce()
  })
})
