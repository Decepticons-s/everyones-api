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
}>

export function combineHealthChecks(dependencies: readonly DependencyHealth[]): CombinedHealth {
  const hasDownDependency = dependencies.some((dependency) => dependency.status === 'down')

  return Object.freeze({
    status: hasDownDependency ? 'degraded' : 'ready',
    dependencies: dependencies.map((dependency) => Object.freeze({ ...dependency })),
  })
}
