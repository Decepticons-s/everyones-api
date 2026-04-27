import {
  assertValidAdminManualRateLimiterConfiguration,
  type AdminManualRateLimiterConfiguration,
} from './admin-manual-rate-limiter-config'

export type AdminManualReconcileRateLimiterRequest = Readonly<{
  connectorSessionId: string
}>

type AdminManualReconcileRateLimiterEntry = Readonly<{
  timestamps: readonly number[]
  lastSeenAt: number
}>

type AdminManualReconcileRateLimiterDependencies = Readonly<{
  now?: () => number
}> & AdminManualRateLimiterConfiguration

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

  const now = dependencies.now ?? Date.now
  const state = new Map<string, AdminManualReconcileRateLimiterEntry>()

  return Object.freeze({
    shouldAllow: (request) => {
      const currentTime = now()
      evictStaleEntries(state, currentTime, dependencies.staleKeyTtlMs)

      const existing = state.get(request.connectorSessionId)

      if (!existing && state.size >= dependencies.maxEntries) {
        ensureCapacity(state, dependencies.maxEntries)
      }
      const windowStart = currentTime - dependencies.windowMs
      const recent = (existing?.timestamps ?? []).filter((timestamp) => timestamp >= windowStart)

      if (recent.length >= dependencies.maxRequestsPerWindow) {
        state.set(
          request.connectorSessionId,
          Object.freeze({
            timestamps: Object.freeze([...recent]),
            lastSeenAt: currentTime,
          }),
        )
        return false
      }

      state.set(
        request.connectorSessionId,
        Object.freeze({
          timestamps: Object.freeze([...recent, currentTime]),
          lastSeenAt: currentTime,
        }),
      )
      return true
    },
    reset: () => {
      state.clear()
    },
    getEntryCount: () => state.size,
    hasEntry: (connectorSessionId) => state.has(connectorSessionId),
  })
}

function evictStaleEntries(state: Map<string, AdminManualReconcileRateLimiterEntry>, currentTime: number, staleKeyTtlMs: number): void {
  const staleBefore = currentTime - staleKeyTtlMs

  for (const [key, entry] of state.entries()) {
    if (entry.lastSeenAt < staleBefore) {
      state.delete(key)
    }
  }
}

function ensureCapacity(state: Map<string, AdminManualReconcileRateLimiterEntry>, maxEntries: number): void {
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

