import type { ConnectorHealthState, SupplierConnectorType, SupportedSupplierProvider } from '@/modules/connector/supplier-connector'

export type SupplierAccountStatus =
  | 'pending_connection'
  | 'connected'
  | 'health_checking'
  | 'active'
  | 'cooldown'
  | 'disabled'
  | 'revoked'
  | 'error'

export type SupplierQuotaPolicyStatus = 'draft' | 'active' | 'paused' | 'expired'
export type SupplierQuotaPeriodType = 'daily' | 'weekly' | 'monthly' | 'provider_period'

export type SupplierAccountRecord = Readonly<{
  id: string
  connectorSessionId: string
  supplierUserId: string
  provider: SupportedSupplierProvider
  planTier: string | null
  accountLabel: string
  connectorType: SupplierConnectorType
  authId: string
  connectorAccountRef: string
  encryptedCredentialRef: string | null
  routeWeight: number
  status: SupplierAccountStatus
  healthState: ConnectorHealthState
  lastHealthCheckAt: string | null
  lastTokenRefreshAt: string | null
  cooldownUntil: string | null
  failureCountRecent: number
  latencyEwmaMs: number | null
  createdAt: string
  updatedAt: string
  disabledAt: string | null
}>

export type SupplierAccountView = Readonly<{
  id: string
  supplierUserId: string
  provider: SupportedSupplierProvider
  planTier: string | null
  accountLabel: string
  connectorType: SupplierConnectorType
  status: SupplierAccountStatus
  healthState: ConnectorHealthState
  lastHealthCheckAt: string | null
  lastTokenRefreshAt: string | null
  cooldownUntil: string | null
  failureCountRecent: number
  latencyEwmaMs: number | null
  createdAt: string
  updatedAt: string
  disabledAt: string | null
}>

export type SupplierConnectorSessionRecord = Readonly<{
  id: string
  supplierUserId: string
  provider: SupportedSupplierProvider
  connectorType: SupplierConnectorType | 'mock'
  connectorSessionRef: string
  authorizationUrl: string
  status: 'pending' | 'completing' | 'completion_unknown' | 'completed' | 'expired' | 'failed'
  expiresAt: string
  completionReservationToken: string | null
  completionReservedUntil: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}>
