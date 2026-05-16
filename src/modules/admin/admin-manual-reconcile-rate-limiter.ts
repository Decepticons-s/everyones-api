import { assertValidAdminManualRateLimiterConfiguration } from './admin-manual-rate-limiter-config'
import {
  createAdminManualInMemorySlidingWindowRateLimiter,
  type AdminManualInMemorySlidingWindowRateLimiterDependencies,
} from './admin-manual-in-memory-sliding-window-rate-limiter'

export type AdminManualReconcileRateLimiterRequest = Readonly<{
  connectorSessionId: string
}>

type AdminManualReconcileRateLimiterDependencies =
  AdminManualInMemorySlidingWindowRateLimiterDependencies

export type AdminManualReconcileRateLimiter = Readonly<{
  shouldAllow: (request: AdminManualReconcileRateLimiterRequest) => boolean
  reset: () => void
  getEntryCount: () => number
  hasEntry: (connectorSessionId: string) => boolean
}>

export function createAdminManualReconcileRateLimiter(
  dependencies: AdminManualReconcileRateLimiterDependencies,
): AdminManualReconcileRateLimiter {
  assertValidAdminManualRateLimiterConfiguration(dependencies)

  const limiter = createAdminManualInMemorySlidingWindowRateLimiter(dependencies)

  return Object.freeze({
    shouldAllow: (request): boolean => limiter.shouldAllowByKey(request.connectorSessionId),
    reset: (): void => {
      limiter.reset()
    },
    getEntryCount: (): number => limiter.getEntryCount(),
    hasEntry: (connectorSessionId): boolean => limiter.hasEntry(connectorSessionId),
  })
}

