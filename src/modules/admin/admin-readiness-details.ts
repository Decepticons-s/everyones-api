import type { SupplierConnectorSidecarReadiness } from '@/modules/connector/supplier-connector-runtime'
import type { CombinedHealth, DependencyHealth, DependencyStatus, ReadinessStatus } from '@/modules/health/health'

export type AdminReadinessDependencyDetails = Readonly<{
  name: string
  status: DependencyStatus
  message: string | null
}>

export type AdminReadinessDetails = Readonly<{
  status: ReadinessStatus
  dependencies: readonly AdminReadinessDependencyDetails[]
  supplierConnector: Readonly<{
    sidecarReadiness: SupplierConnectorSidecarReadiness
  }>
}>

export const ADMIN_READINESS_STATUSES = Object.freeze(['ready', 'degraded'] as const satisfies readonly ReadinessStatus[])
export const ADMIN_READINESS_DEPENDENCY_STATUSES = Object.freeze(['up', 'down'] as const satisfies readonly DependencyStatus[])
export const ADMIN_READINESS_SIDECAR_READINESS_VALUES = Object.freeze([
  'mock_fallback_allowed',
  'sidecar_config_missing_fail_closed',
  'sidecar_configured',
] as const satisfies readonly SupplierConnectorSidecarReadiness[])

const SAFE_DEPENDENCY_MESSAGES = Object.freeze(new Set(['database_unavailable', 'redis_unavailable']))
const DEFAULT_SIDECAR_READINESS: SupplierConnectorSidecarReadiness = 'sidecar_config_missing_fail_closed'

export function toAdminReadinessDetails(readiness: CombinedHealth): AdminReadinessDetails {
  return Object.freeze({
    status: readiness.status,
    dependencies: Object.freeze(readiness.dependencies.map(toAdminReadinessDependencyDetails)),
    supplierConnector: Object.freeze({
      sidecarReadiness: readiness.supplierConnector?.sidecarReadiness ?? DEFAULT_SIDECAR_READINESS,
    }),
  })
}

function toAdminReadinessDependencyDetails(dependency: DependencyHealth): AdminReadinessDependencyDetails {
  return Object.freeze({
    name: dependency.name,
    status: dependency.status,
    message: getSafeDependencyMessage(dependency.message),
  })
}

function getSafeDependencyMessage(message: string | undefined): string | null {
  if (!message) {
    return null
  }

  return SAFE_DEPENDENCY_MESSAGES.has(message) ? message : 'dependency_unavailable'
}
