import { describe, expect, test } from 'vitest'

import { createRequestContext } from '@/modules/observability/request-context'

describe('request context', () => {
  test('uses provided request id without mutating headers', () => {
    const headers = new Headers({ 'x-request-id': 'request-123' })

    const context = createRequestContext(headers)

    expect(context.requestId).toBe('request-123')
    expect(headers.get('x-request-id')).toBe('request-123')
  })

  test('generates a request id when missing', () => {
    const context = createRequestContext(new Headers())

    expect(context.requestId).toMatch(/^req_/)
  })
})
