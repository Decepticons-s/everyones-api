import { randomUUID } from 'node:crypto'

import { assertConnectorResultHasNoFinancialTruth } from '@/modules/connector/connector-boundary'
import { assertSafeConnectorAuthorizationUrl, type ConnectorAuthorizationUrlPolicy } from '@/modules/connector/connector-safety'
import type {
  ConnectorHealthState,
  RefreshHealthResult,
  StartConnectionRequest,
  StartedConnectionResult,
  SupplierConnector,
} from '@/modules/connector/supplier-connector'

import type { SupplierRepository } from './supplier-repository'
import type { SupplierAccountRecord, SupplierAccountStatus, SupplierAccountView } from './supplier-types'

export type { SupplierAccountRecord, SupplierAccountStatus, SupplierAccountView } from './supplier-types'

export type CompleteSupplierConnectionRequest = Readonly<{
  supplierUserId: string
  provider: 'openai'
  connectorSessionRef: string
}>

export type RefreshSupplierHealthRequest = Readonly<{
  supplierUserId: string
  supplierAccountId: string
}>

export type SupplierService = Readonly<{
  startConnection: (request: StartConnectionRequest) => Promise<StartedConnectionResult>
  completeConnection: (request: CompleteSupplierConnectionRequest) => Promise<Readonly<{ account: SupplierAccountView }>>
  refreshHealth: (request: RefreshSupplierHealthRequest) => Promise<Extract<RefreshHealthResult, { status: 'checked' }>>
  listAccountViews: (supplierUserId: string) => Promise<readonly SupplierAccountView[]>
}>

type SupplierServiceDependencies = Readonly<{
  repository: SupplierRepository
  connector: SupplierConnector
  authorizationUrlPolicy?: ConnectorAuthorizationUrlPolicy
}>

const defaultAuthorizationUrlPolicy = Object.freeze({
  allowedHttpsHosts: Object.freeze([]),
  allowLocalHttp: false,
})

const allowedTransitions: Readonly<Record<SupplierAccountStatus, readonly SupplierAccountStatus[]>> = Object.freeze({
  pending_connection: transitionTargets('connected', 'disabled', 'revoked', 'error'),
  connected: transitionTargets('health_checking', 'disabled', 'revoked', 'error'),
  health_checking: transitionTargets('active', 'cooldown', 'disabled', 'revoked', 'error'),
  active: transitionTargets('health_checking', 'cooldown', 'disabled', 'revoked', 'error'),
  cooldown: transitionTargets('health_checking', 'active', 'disabled', 'revoked', 'error'),
  disabled: transitionTargets('revoked'),
  revoked: transitionTargets(),
  error: transitionTargets('health_checking', 'disabled', 'revoked'),
})

export function createSupplierService(dependencies: SupplierServiceDependencies): SupplierService {
  const authorizationUrlPolicy = dependencies.authorizationUrlPolicy ?? defaultAuthorizationUrlPolicy

  return Object.freeze({
    startConnection: async (request) => {
      await dependencies.repository.assertSupplierUserCanConnect(request.supplierUserId)
      let result: Awaited<ReturnType<SupplierConnector['startConnection']>>

      try {
        result = await dependencies.connector.startConnection(request)
      } catch (error) {
        throw toSafeConnectorError(error)
      }

      if (result.status === 'unavailable') {
        throw new Error(result.reason)
      }

      assertConnectorResultHasNoFinancialTruth(result)
      assertSafeConnectorAuthorizationUrl(result.authorizationUrl, authorizationUrlPolicy)

      await dependencies.repository.createConnectorSession({
        id: randomUUID(),
        supplierUserId: request.supplierUserId,
        provider: result.provider,
        connectorType: result.connectorType,
        connectorSessionRef: result.connectorSessionRef,
        authorizationUrl: result.authorizationUrl,
        expiresAt: result.expiresAt,
      })

      return result
    },
    completeConnection: async (request) => {
      const session = await dependencies.repository.reserveConnectorSession(request.connectorSessionRef, request.supplierUserId, request.provider)

      try {
        const result = await dependencies.connector.completeConnection(request)

        if (result.status === 'unavailable') {
          throw new Error(result.reason)
        }

        assertConnectorResultHasNoFinancialTruth(result)

        const account = await dependencies.repository.finalizeConnection({
          connectorSessionId: session.id,
          completionReservationToken: requireCompletionReservationToken(session.completionReservationToken),
          account: {
            id: randomUUID(),
            supplierUserId: request.supplierUserId,
            provider: result.provider,
            accountLabel: result.accountLabel,
            connectorType: result.connectorType,
            connectorAccountRef: result.connectorAccountRef,
            encryptedCredentialRef: result.encryptedCredentialRef,
            status: 'connected',
          },
        })

        return Object.freeze({ account: toSupplierAccountView(account) })
      } catch (error) {
        return await markConnectorSessionFailed(
          dependencies.repository,
          session.id,
          requireCompletionReservationToken(session.completionReservationToken),
          toSafeConnectorError(error),
        )
      }
    },
    refreshHealth: async (request) => {
      const account = await dependencies.repository.findSupplierAccountById(request.supplierAccountId)

      if (!account || account.supplierUserId !== request.supplierUserId) {
        throw new Error('supplier_account_not_found')
      }

      assertSupplierStatusTransition(account.status, 'health_checking')
      await dependencies.repository.markSupplierHealthChecking(account.id, account.status)

      try {
        const result = await dependencies.connector.refreshHealth({
          supplierAccountId: account.id,
          connectorAccountRef: account.connectorAccountRef,
          provider: account.provider,
        })

        if (result.status === 'unavailable') {
          throw new Error(result.reason)
        }

        assertConnectorResultHasNoFinancialTruth(result)
        const safeResult = toRefreshHealthView(result)
        const nextStatus = getStatusForHealth(result.healthState)
        assertSupplierStatusTransition('health_checking', nextStatus)
        await dependencies.repository.updateSupplierHealth({
          id: account.id,
          expectedStatus: 'health_checking',
          status: nextStatus,
          healthState: result.healthState,
          checkedAt: result.checkedAt,
          lastTokenRefreshAt: result.lastTokenRefreshAt,
          cooldownUntil: result.cooldownUntil,
        })

        return safeResult
      } catch (error) {
        const safeError = error instanceof Error && error.message === 'supplier_connector_not_configured' ? error : toSafeConnectorError(error)

        return await markSupplierHealthFailed(dependencies.repository, account, safeError)
      }
    },
    listAccountViews: async (supplierUserId) => {
      const accounts = await dependencies.repository.listSupplierAccountsByUserId(supplierUserId)

      return accounts.map((account) => toSupplierAccountView(account))
    },
  })
}

async function markConnectorSessionFailed(
  repository: SupplierRepository,
  connectorSessionId: string,
  completionReservationToken: string,
  cause: unknown,
): Promise<never> {
  try {
    await repository.failConnectorSession(connectorSessionId, completionReservationToken)
  } catch (cleanupError) {
    throw combineFailureWithCleanupError(cause, cleanupError)
  }

  throw normalizeError(cause)
}

async function markSupplierHealthFailed(repository: SupplierRepository, account: SupplierAccountRecord, cause: unknown): Promise<never> {
  try {
    await repository.updateSupplierHealth({
      id: account.id,
      expectedStatus: 'health_checking',
      status: 'error',
      healthState: 'unhealthy',
      checkedAt: new Date().toISOString(),
      lastTokenRefreshAt: account.lastTokenRefreshAt,
      cooldownUntil: account.cooldownUntil,
    })
  } catch (cleanupError) {
    throw combineFailureWithCleanupError(cause, cleanupError)
  }

  throw normalizeError(cause)
}

function combineFailureWithCleanupError(cause: unknown, cleanupError: unknown): AggregateError | Error {
  const normalizedCause = normalizeError(cause)
  const normalizedCleanupError = normalizeError(cleanupError)

  if (normalizedCause === normalizedCleanupError) {
    return normalizedCause
  }

  return new AggregateError([normalizedCause, normalizedCleanupError], 'supplier_cleanup_failed_after_operation_error')
}

function toSafeConnectorError(error: unknown): Error {
  void error

  return new Error('supplier_connector_operation_failed')
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function requireCompletionReservationToken(completionReservationToken: string | null): string {
  if (!completionReservationToken) {
    throw new Error('supplier_connector_session_not_found')
  }

  return completionReservationToken
}

function transitionTargets(...targets: readonly SupplierAccountStatus[]): readonly SupplierAccountStatus[] {
  return Object.freeze([...targets])
}

export function assertSupplierStatusTransition(from: SupplierAccountStatus, to: SupplierAccountStatus): void {
  if (!allowedTransitions[from].includes(to)) {
    throw new Error('invalid_supplier_status_transition')
  }
}

export function toSupplierAccountView(account: SupplierAccountRecord): SupplierAccountView {
  return Object.freeze({
    id: account.id,
    supplierUserId: account.supplierUserId,
    provider: account.provider,
    accountLabel: account.accountLabel,
    connectorType: account.connectorType,
    status: account.status,
    healthState: account.healthState,
    lastHealthCheckAt: account.lastHealthCheckAt,
    lastTokenRefreshAt: account.lastTokenRefreshAt,
    cooldownUntil: account.cooldownUntil,
    failureCountRecent: account.failureCountRecent,
    latencyEwmaMs: account.latencyEwmaMs,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    disabledAt: account.disabledAt,
  })
}

function toRefreshHealthView(result: Extract<RefreshHealthResult, { status: 'checked' }>): Extract<RefreshHealthResult, { status: 'checked' }> {
  return Object.freeze({
    status: result.status,
    healthState: result.healthState,
    supportedModels: Object.freeze([...result.supportedModels]),
    checkedAt: result.checkedAt,
    lastTokenRefreshAt: result.lastTokenRefreshAt,
    cooldownUntil: result.cooldownUntil,
    ...(result.safeMessage ? { safeMessage: result.safeMessage } : {}),
  })
}

function getStatusForHealth(healthState: ConnectorHealthState): SupplierAccountStatus {
  if (healthState === 'healthy' || healthState === 'degraded') {
    return 'active'
  }

  if (healthState === 'cooldown') {
    return 'cooldown'
  }

  return 'error'
}
