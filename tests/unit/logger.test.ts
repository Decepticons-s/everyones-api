import { describe, expect, test } from 'vitest'

import { createStructuredLog } from '@/modules/observability/logger'

describe('structured logger', () => {
  test('creates parseable structured log events', () => {
    const log = createStructuredLog({
      level: 'info',
      event: 'gateway.request.started',
      requestId: 'request-123',
      metadata: { route: '/api/health' },
    })

    expect(JSON.parse(log)).toMatchObject({
      level: 'info',
      event: 'gateway.request.started',
      requestId: 'request-123',
      metadata: { route: '/api/health' },
    })
  })

  test('defaults metadata to an empty object', () => {
    const log = createStructuredLog({ level: 'warn', event: 'redis.degraded' })

    expect(JSON.parse(log)).toMatchObject({ metadata: {} })
  })
})
