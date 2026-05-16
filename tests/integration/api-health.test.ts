import { describe, expect, test } from 'vitest'

import { GET } from '../../app/api/health/route'

describe('health API', () => {
  test('returns minimal health response without request id surface', async () => {
    const response = GET()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('x-request-id')).toBeNull()
    expect(body).toEqual({ status: 'ok' })
    expect(body).not.toHaveProperty('requestId')
  })
})
