import { assertValidAdminManualRateLimiterConfiguration } from './admin-manual-rate-limiter-config'
import {
  createAdminManualInMemorySlidingWindowRateLimiter,
  type AdminManualInMemorySlidingWindowRateLimiterDependencies,
} from './admin-manual-in-memory-sliding-window-rate-limiter'

export type AdminManualHealthRefreshRateLimiterRequest = Readonly<{
  supplierAccountId: string
}>

type AdminManualHealthRefreshRateLimiterDependencies =
  AdminManualInMemorySlidingWindowRateLimiterDependencies

export type AdminManualHealthRefreshRateLimiter = Readonly<{
  shouldAllow: (request: AdminManualHealthRefreshRateLimiterRequest) => boolean
  reset: () => void
  getEntryCount: () => number
  hasEntry: (supplierAccountId: string) => boolean
}>

export function createAdminManualHealthRefreshRateLimiter(
  dependencies: AdminManualHealthRefreshRateLimiterDependencies,
): AdminManualHealthRefreshRateLimiter {
  assertValidAdminManualRateLimiterConfiguration(dependencies)

  const limiter = createAdminManualInMemorySlidingWindowRateLimiter(dependencies)

  return Object.freeze({
    shouldAllow: (request): boolean => limiter.shouldAllowByKey(request.supplierAccountId),
    reset: (): void => {
      limiter.reset()
    },
    getEntryCount: (): number => limiter.getEntryCount(),
    hasEntry: (supplierAccountId): boolean => limiter.hasEntry(supplierAccountId),
  })
}

