import { describe, expect, test } from 'vitest'

import type { AppConfig } from '@/config/env'
import { createSupplierConnectorContext } from '@/modules/suppliers/supplier-route-support'

const baseConfig = Object.freeze({
  databaseUrl: 'postgres://postgres:postgres@localhost:5432/everyones_api',
  redisUrl: 'redis://localhost:6379',
  authSessionSecret: 'a'.repeat(32),
})

function createConfig(overrides: Partial<AppConfig>): AppConfig {
  return Object.freeze({
    ...baseConfig,
    nodeEnv: 'development' as const,
    cliproxySidecar: null,
    ...overrides,
  })
}

describe('createSupplierConnectorContext', () => {
  test('uses the mock supplier connector outside production when connector config is missing', async () => {
    const context = createSupplierConnectorContext(createConfig({ nodeEnv: 'development', cliproxySidecar: null }))

    const started = await context.connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    expect(started).toEqual({
      status: 'started',
      connectorType: 'mock',
      provider: 'openai',
      authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
      connectorSessionRef: expect.stringMatching(/^mock-session:/),
      expiresAt: '2099-01-01T00:15:00.000Z',
    })
    expect(context.authorizationUrlPolicy.allowedEntries).toEqual([
      { protocol: 'http:', hostname: 'localhost', port: '3010', pathPrefix: '/mock/cliproxy/connect' },
    ])
  })

  test('fails closed in production when connector config is missing', async () => {
    const context = createSupplierConnectorContext(createConfig({ nodeEnv: 'production', cliproxySidecar: null }))

    const started = await context.connector.startConnection({ supplierUserId: 'supplier-user-1', provider: 'openai' })

    expect(started).toEqual({ status: 'unavailable', reason: 'supplier_connector_not_configured' })
    expect(context.authorizationUrlPolicy.allowedEntries).toEqual([])
  })
})
