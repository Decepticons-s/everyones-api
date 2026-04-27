import {
  assertValidAdminManualRateLimiterConfiguration,
  type AdminManualRateLimiterConfiguration,
} from './admin-manual-rate-limiter-config'

export type AdminManualInMemorySlidingWindowRateLimiterEntry = Readonly<{
  timestamps: readonly number[]
  lastSeenAt: number
}>

export type AdminManualInMemorySlidingWindowRateLimiterDependencies = Readonly<{
  now?: () => number
}> & AdminManualRateLimiterConfiguration

export type AdminManualInMemorySlidingWindowRateLimiter = Readonly<{
  shouldAllowByKey: (key: string) => boolean
  reset: () => void
  getEntryCount: () => number
  hasEntry: (key: string) => boolean
}>

export function createAdminManualInMemorySlidingWindowRateLimiter(
  dependencies: AdminManualInMemorySlidingWindowRateLimiterDependencies,
): AdminManualInMemorySlidingWindowRateLimiter {
  assertValidAdminManualRateLimiterConfiguration(dependencies)

  const now = dependencies.now ?? Date.now
  const state = new Map<string, AdminManualInMemorySlidingWindowRateLimiterEntry>()

  return Object.freeze({
    shouldAllowByKey: (key: string): boolean => {
      const currentTime = now()
      evictStaleEntries(state, currentTime, dependencies.staleKeyTtlMs)

      const existing = state.get(key)

      if (!existing && state.size >= dependencies.maxEntries) {
        ensureCapacity(state, dependencies.maxEntries)
      }

      const windowStart = currentTime - dependencies.windowMs
      const recent = (existing?.timestamps ?? []).filter((timestamp) => timestamp >= windowStart)

      if (recent.length >= dependencies.maxRequestsPerWindow) {
        state.set(
          key,
          Object.freeze({
            timestamps: Object.freeze([...recent]),
            lastSeenAt: currentTime,
          }),
        )

        return false
      }

      state.set(
        key,
        Object.freeze({
          timestamps: Object.freeze([...recent, currentTime]),
          lastSeenAt: currentTime,
        }),
      )

      return true
    },
    reset: (): void => {
      state.clear()
    },
    getEntryCount: (): number => state.size,
    hasEntry: (key: string): boolean => state.has(key),
  })
}

function evictStaleEntries(
  state: Map<string, AdminManualInMemorySlidingWindowRateLimiterEntry>,
  currentTime: number,
  staleKeyTtlMs: number,
): void {
  const staleBefore = currentTime - staleKeyTtlMs

  for (const [key, entry] of state.entries()) {
    if (entry.lastSeenAt < staleBefore) {
      state.delete(key)
    }
  }
}

function ensureCapacity(
  state: Map<string, AdminManualInMemorySlidingWindowRateLimiterEntry>,
  maxEntries: number,
): void {
  if (state.size < maxEntries) {
    return
  }

  let oldestKey: string | undefined
  let oldestLastSeenAt = Number.POSITIVE_INFINITY

  for (const [key, entry] of state.entries()) {
    if (entry.lastSeenAt < oldestLastSeenAt) {
      oldestLastSeenAt = entry.lastSeenAt
      oldestKey = key
    }
  }

  if (oldestKey) {
    state.delete(oldestKey)
  }
}
