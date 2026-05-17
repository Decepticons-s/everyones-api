import { z } from 'zod'

const supplierAccountStatuses = [
  'pending_connection',
  'connected',
  'health_checking',
  'active',
  'cooldown',
  'disabled',
  'revoked',
  'error',
] as const

const connectorHealthStates = ['unknown', 'healthy', 'degraded', 'unhealthy', 'cooldown'] as const

const connectorTypes = ['cliproxy_sidecar'] as const

const supplierProviders = ['openai', 'anthropic', 'gemini'] as const

export const adminManualSafeSupplierAccountViewSchema = z.object({
  id: z.string().min(1),
  supplierUserId: z.string().min(1),
  provider: z.enum(supplierProviders),
  planTier: z.string().min(1).nullable(),
  accountLabel: z.string().min(1),
  connectorType: z.enum(connectorTypes),
  status: z.enum(supplierAccountStatuses),
  healthState: z.enum(connectorHealthStates),
  lastHealthCheckAt: z.string().datetime({ offset: true }).nullable(),
  lastTokenRefreshAt: z.string().datetime({ offset: true }).nullable(),
  cooldownUntil: z.string().datetime({ offset: true }).nullable(),
  failureCountRecent: z.number().int(),
  latencyEwmaMs: z.number().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  disabledAt: z.string().datetime({ offset: true }).nullable(),
})

export const adminManualSafeSupplierAccountSuccessDataSchema = z.object({
  account: adminManualSafeSupplierAccountViewSchema,
})

export type AdminManualSafeSupplierAccountSuccessData = z.infer<typeof adminManualSafeSupplierAccountSuccessDataSchema>
