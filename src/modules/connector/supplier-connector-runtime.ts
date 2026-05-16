import type { AppConfig } from '@/config/env'

import { createCLIProxySidecarConnector } from './cliproxy-sidecar-connector'
import { createMockSupplierConnector } from './mock-supplier-connector'
import type { SupplierConnector, SupplierConnectorRuntime, SupplierConnectorType } from './supplier-connector'

type SupplierConnectorFactory = () => SupplierConnector

export type SupplierConnectorSidecarReadiness =
  | 'mock_fallback_allowed'
  | 'sidecar_config_missing_fail_closed'
  | 'sidecar_configured'

type ResolveSupplierConnectorFactoryInput = Readonly<{
  config: AppConfig
  connectorType?: SupplierConnectorRuntime
  createMockSupplierConnector?: () => SupplierConnector
  createCLIProxySidecarConnector?: (input: Readonly<{ config: NonNullable<AppConfig['cliproxySidecar']> }>) => SupplierConnector
}>

function shouldUseSidecarConnector(config: AppConfig, connectorType: SupplierConnectorRuntime): connectorType is SupplierConnectorType {
  return config.cliproxySidecar !== null && connectorType === 'cliproxy_sidecar'
}

function shouldThrowForMissingSidecarConfig(input: Readonly<{ config: AppConfig; connectorType: SupplierConnectorRuntime }>): boolean {
  return input.connectorType === 'cliproxy_sidecar' && input.config.cliproxySidecar === null && input.config.nodeEnv === 'production'
}

export function classifySupplierConnectorReadiness(config: AppConfig): SupplierConnectorSidecarReadiness {
  if (config.cliproxySidecar !== null) {
    return 'sidecar_configured'
  }

  if (config.nodeEnv === 'production') {
    return 'sidecar_config_missing_fail_closed'
  }

  return 'mock_fallback_allowed'
}

export function resolveSupplierConnectorFactory(input: ResolveSupplierConnectorFactoryInput): SupplierConnectorFactory {
  const createMock = input.createMockSupplierConnector ?? createMockSupplierConnector
  const createSidecar = input.createCLIProxySidecarConnector ?? createCLIProxySidecarConnector
  const connectorType = input.connectorType ?? 'mock'

  if (shouldThrowForMissingSidecarConfig(Object.freeze({ config: input.config, connectorType }))) {
    throw new Error('supplier_connector_not_configured')
  }

  if (!shouldUseSidecarConnector(input.config, connectorType)) {
    return createMock
  }

  const sidecarConfig = input.config.cliproxySidecar
  if (sidecarConfig === null) {
    return createMock
  }

  return () => createSidecar(Object.freeze({ config: sidecarConfig }))
}
