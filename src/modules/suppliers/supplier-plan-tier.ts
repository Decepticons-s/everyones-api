const planTierSeparatorPattern = /[\s_]+/gu
const planTierAliasSeparatorPattern = /[^a-z0-9]+/gu

export function normalizeSupplierPlanTier(rawPlanTier: string | null | undefined): string | null {
  if (rawPlanTier === null || rawPlanTier === undefined) {
    return null
  }

  const normalizedPlanTier = rawPlanTier.trim().toLowerCase().replace(planTierSeparatorPattern, '-')

  if (normalizedPlanTier.length === 0) {
    return null
  }

  const compactPlanTier = normalizedPlanTier.replace(planTierAliasSeparatorPattern, '')

  if (compactPlanTier === 'prolite') {
    return 'pro'
  }

  if (compactPlanTier === 'plus' || compactPlanTier === 'pro' || compactPlanTier === 'max') {
    return compactPlanTier
  }

  return normalizedPlanTier
}
