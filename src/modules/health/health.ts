import type { SupplierConnectorSidecarReadiness } from '@/modules/connector/supplier-connector-runtime'

export type DependencyStatus = 'up' | 'down'
export type ReadinessStatus = 'ready' | 'degraded'

export type DependencyHealth = Readonly<{
  name: 'database' | 'redis'
  status: DependencyStatus
  message?: string
}>

export type CombinedHealth = Readonly<{
  status: ReadinessStatus
  dependencies: readonly DependencyHealth[]
  supplierConnector?: Readonly<{
    sidecarReadiness: SupplierConnectorSidecarReadiness
  }>
}>

export type PublicCombinedHealth = Readonly<{
  status: ReadinessStatus
}>

export function toPublicCombinedHealth(health: CombinedHealth): PublicCombinedHealth {
  return Object.freeze({
    status: health.status,
  })
}

export function combineHealthChecks(dependencies: readonly DependencyHealth[]): CombinedHealth {
  const hasDownDependency = dependencies.some((dependency) => dependency.status === 'down')

  const frozenDependencies = dependencies.map((dependency) =>
    Object.freeze({
      ...dependency,
    }),
  )

  return Object.freeze({
    status: hasDownDependency ? 'degraded' : 'ready',
    dependencies: frozenDependencies,
  })
}
