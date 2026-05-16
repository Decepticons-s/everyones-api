export type AdminManualRateLimiterConfiguration = Readonly<{
  windowMs: number
  maxRequestsPerWindow: number
  staleKeyTtlMs: number
  maxEntries: number
}>

export function assertValidAdminManualRateLimiterConfiguration(
  configuration: AdminManualRateLimiterConfiguration,
): void {
  if (!isPositiveFiniteInteger(configuration.windowMs)) {
    throw new Error('invalid_rate_limiter_configuration')
  }

  if (!isPositiveFiniteInteger(configuration.maxRequestsPerWindow)) {
    throw new Error('invalid_rate_limiter_configuration')
  }

  if (!isPositiveFiniteInteger(configuration.staleKeyTtlMs)) {
    throw new Error('invalid_rate_limiter_configuration')
  }

  if (!isPositiveFiniteInteger(configuration.maxEntries)) {
    throw new Error('invalid_rate_limiter_configuration')
  }
}

function isPositiveFiniteInteger(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value) && value > 0
}
