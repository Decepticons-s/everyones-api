import type { AppConfig } from '@/config/env'

import { createCLIProxySidecarConnector } from './cliproxy-sidecar-connector'
import { createMockSupplierConnector } from './mock-supplier-connector'
import type { SupplierConnector, SupplierConnectorRuntime, SupplierConnectorType } from './supplier-connector'

type SupplierConnectorFactory = () => SupplierConnector

type ResolveSupplierConnectorFactoryInput = Readonly<{
  config: AppConfig
  connectorType?: SupplierConnectorRuntime
  createMockSupplierConnector?: () => SupplierConnector
  createCLIProxySidecarConnector?: (input: Readonly<{ config: NonNullable<AppConfig['cliproxySidecar']> }>) => SupplierConnector
}>

function shouldUseSidecarConnector(config: AppConfig, connectorType: SupplierConnectorRuntime): connectorType is SupplierConnectorType {
  return config.cliproxySidecar !== null && connectorType === 'cliproxy_sidecar'
}

export function resolveSupplierConnectorFactory(input: ResolveSupplierConnectorFactoryInput): SupplierConnectorFactory {
  const createMock = input.createMockSupplierConnector ?? createMockSupplierConnector
  const createSidecar = input.createCLIProxySidecarConnector ?? createCLIProxySidecarConnector
  const connectorType = input.connectorType ?? 'mock'

  if (!shouldUseSidecarConnector(input.config, connectorType)) {
    return createMock
  }

  const sidecarConfig = input.config.cliproxySidecar
  if (sidecarConfig === null) {
    return createMock
  }

  return () => createSidecar(Object.freeze({ config: sidecarConfig }))
}
