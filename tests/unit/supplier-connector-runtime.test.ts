import { describe, expect, test, vi } from 'vitest'

import type { AppConfig } from '@/config/env'
import { classifySupplierConnectorReadiness, resolveSupplierConnectorFactory } from '@/modules/connector/supplier-connector-runtime'
import type {
  CompleteConnectionResult,
  RefreshHealthResult,
  StartConnectionResult,
  SupplierConnector,
} from '@/modules/connector/supplier-connector'

const createTestSupplierConnector = (): SupplierConnector =>
  Object.freeze({
    startConnection: vi.fn(async (): Promise<StartConnectionResult> => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' })),
    completeConnection: vi.fn(async (): Promise<CompleteConnectionResult> => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' })),
    refreshHealth: vi.fn(async (): Promise<RefreshHealthResult> => Object.freeze({ status: 'unavailable', reason: 'supplier_connector_not_configured' })),
    executeStreamingRequest: vi.fn(async function* () {}),
  })

describe('supplier connector runtime selector', () => {
  test('returns mock runtime when cliproxy sidecar config is null', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: null,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    const factory = resolveSupplierConnectorFactory({ config, createMockSupplierConnector, createCLIProxySidecarConnector })

    factory()

    expect(createMockSupplierConnector).toHaveBeenCalledTimes(1)
    expect(createCLIProxySidecarConnector).not.toHaveBeenCalled()
  })

  test('returns mock runtime by default when cliproxy sidecar config is present without connector type', () => {
    const sidecarConfig = Object.freeze({
      baseUrl: 'http://127.0.0.1:8787',
      timeoutMs: 500,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'http:' as const,
          hostname: '127.0.0.1',
          pathPrefix: '/oauth',
        }),
      ]),
    })

    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: sidecarConfig,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    const factory = resolveSupplierConnectorFactory({ config, createMockSupplierConnector, createCLIProxySidecarConnector })

    factory()

    expect(createMockSupplierConnector).toHaveBeenCalledTimes(1)
    expect(createCLIProxySidecarConnector).not.toHaveBeenCalled()
  })

  test('returns mock runtime when cliproxy sidecar config is present but connector type is mock', () => {
    const sidecarConfig = Object.freeze({
      baseUrl: 'http://127.0.0.1:8787',
      timeoutMs: 500,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'http:' as const,
          hostname: '127.0.0.1',
          pathPrefix: '/oauth',
        }),
      ]),
    })

    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: sidecarConfig,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    const factory = resolveSupplierConnectorFactory({
      config,
      connectorType: 'mock',
      createMockSupplierConnector,
      createCLIProxySidecarConnector,
    })

    factory()

    expect(createMockSupplierConnector).toHaveBeenCalledTimes(1)
    expect(createCLIProxySidecarConnector).not.toHaveBeenCalled()
  })

  test('returns sidecar runtime when cliproxy sidecar config is present and connector type is cliproxy_sidecar', () => {
    const sidecarConfig = Object.freeze({
      baseUrl: 'http://127.0.0.1:8787',
      timeoutMs: 500,
      authorizationUrlAllowlist: Object.freeze([
        Object.freeze({
          protocol: 'http:' as const,
          hostname: '127.0.0.1',
          pathPrefix: '/oauth',
        }),
      ]),
    })

    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: sidecarConfig,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    const factory = resolveSupplierConnectorFactory({
      config,
      connectorType: 'cliproxy_sidecar',
      createMockSupplierConnector,
      createCLIProxySidecarConnector,
    })

    factory()

    expect(createCLIProxySidecarConnector).toHaveBeenCalledTimes(1)
    expect(createCLIProxySidecarConnector).toHaveBeenCalledWith(Object.freeze({ config: sidecarConfig }))
    expect(createMockSupplierConnector).not.toHaveBeenCalled()
  })

  test('returns mock runtime for sidecar connector type when sidecar config is null in non-production', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: null,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    const factory = resolveSupplierConnectorFactory({
      config,
      connectorType: 'cliproxy_sidecar',
      createMockSupplierConnector,
      createCLIProxySidecarConnector,
    })

    factory()

    expect(createMockSupplierConnector).toHaveBeenCalledTimes(1)
    expect(createCLIProxySidecarConnector).not.toHaveBeenCalled()
  })

  test('throws when sidecar connector type is requested in production but sidecar config is null', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'production',
      cliproxySidecar: null,
    }) satisfies AppConfig

    const createMockSupplierConnector = vi.fn(() => createTestSupplierConnector())
    const createCLIProxySidecarConnector = vi.fn(() => createTestSupplierConnector())

    expect(() =>
      resolveSupplierConnectorFactory({
        config,
        connectorType: 'cliproxy_sidecar',
        createMockSupplierConnector,
        createCLIProxySidecarConnector,
      }),
    ).toThrow('supplier_connector_not_configured')

    expect(createMockSupplierConnector).not.toHaveBeenCalled()
    expect(createCLIProxySidecarConnector).not.toHaveBeenCalled()
  })

  test('classifies readiness as mock fallback allowed for non-production without sidecar config', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'test',
      cliproxySidecar: null,
    }) satisfies AppConfig

    expect(classifySupplierConnectorReadiness(config)).toBe('mock_fallback_allowed')
  })

  test('classifies readiness as fail-closed when production sidecar config is missing', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'production',
      cliproxySidecar: null,
    }) satisfies AppConfig

    expect(classifySupplierConnectorReadiness(config)).toBe('sidecar_config_missing_fail_closed')
  })

  test('classifies readiness as sidecar configured when sidecar config is present', () => {
    const config = Object.freeze({
      databaseUrl: 'postgres://test',
      redisUrl: 'redis://test',
      authSessionSecret: 'a'.repeat(32),
      nodeEnv: 'production',
      cliproxySidecar: Object.freeze({
        baseUrl: 'https://sidecar.example.com',
        timeoutMs: 500,
        authorizationUrlAllowlist: Object.freeze([
          Object.freeze({
            protocol: 'https:' as const,
            hostname: 'connect.example.com',
            pathPrefix: '/oauth',
          }),
        ]),
      }),
    }) satisfies AppConfig

    expect(classifySupplierConnectorReadiness(config)).toBe('sidecar_configured')
  })
})
