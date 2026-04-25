import { describe, expect, test } from 'vitest'

import { GET } from '../../app/api/health/route'

describe('health API', () => {
  test('returns safe health response with request id', async () => {
    const request = new Request('http://localhost/api/health', {
      headers: { 'x-request-id': 'request-123' },
    })

    const response = GET(request as never)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('x-request-id')).toBe('request-123')
    expect(body).toEqual({ status: 'ok', requestId: 'request-123' })
  })
})
