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

const PUBLIC_DEPENDENCY_MESSAGE_CODES = Object.freeze(['database_unavailable', 'redis_unavailable'])
const GENERIC_PUBLIC_DEPENDENCY_MESSAGE_CODE = 'dependency_unavailable'

function sanitizeDependencyMessage(message: string | undefined): string | undefined {
  if (message === undefined) {
    return undefined
  }

  if (PUBLIC_DEPENDENCY_MESSAGE_CODES.includes(message)) {
    return message
  }

  return GENERIC_PUBLIC_DEPENDENCY_MESSAGE_CODE
}

export function toPublicCombinedHealth(health: CombinedHealth): CombinedHealth {
  return Object.freeze({
    status: health.status,
    dependencies: health.dependencies.map((dependency) => {
      const publicMessage = sanitizeDependencyMessage(dependency.message)

      return Object.freeze({
        ...dependency,
        ...(publicMessage === undefined ? {} : { message: publicMessage }),
      })
    }),
    ...(health.supplierConnector === undefined
      ? {}
      : {
          supplierConnector: Object.freeze({
            sidecarReadiness: health.supplierConnector.sidecarReadiness,
          }),
        }),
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
