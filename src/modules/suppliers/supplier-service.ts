import { randomUUID } from 'node:crypto'

import { assertConnectorResultHasNoFinancialTruth } from '@/modules/connector/connector-boundary'
import {
  assertSafeConnectorAuthorizationUrl,
  scrubSafeConnectorMessage,
  type ConnectorAuthorizationUrlPolicy,
} from '@/modules/connector/connector-safety'
import { ConnectorCompletionNotCompletedError, ConnectorCompletionUnknownError } from '@/modules/connector/supplier-connector'
import type {
  ConnectorHealthState,
  RefreshHealthResult,
  StartConnectionRequest,
  StartedConnectionResult,
  SupplierConnector,
  SupportedSupplierProvider,
} from '@/modules/connector/supplier-connector'

import { SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR, type SupplierRepository } from './supplier-repository'
import { normalizeSupplierPlanTier } from './supplier-plan-tier'
import type { SupplierAccountRecord, SupplierAccountStatus, SupplierAccountView } from './supplier-types'

export type { SupplierAccountRecord, SupplierAccountStatus, SupplierAccountView } from './supplier-types'

export type CompleteSupplierConnectionRequest = Readonly<{
  supplierUserId: string
  provider: SupportedSupplierProvider
  connectorSessionRef: string
}>

export type RefreshSupplierHealthRequest = Readonly<{
  supplierUserId: string
  supplierAccountId: string
}>

export type RefreshHealthByAccountIdRequest = Readonly<{
  supplierAccountId: string
}>

export type ReconcileConnectionCompletionBySessionIdRequest = Readonly<{
  connectorSessionId: string
}>

export type RefreshHealthByAccountIdResult = Readonly<{
  account: SupplierAccountView
  safeMessage?: string
}>

export type SupplierService = Readonly<{
  startConnection: (request: StartConnectionRequest) => Promise<StartedConnectionResult>
  completeConnection: (request: CompleteSupplierConnectionRequest) => Promise<Readonly<{ account: SupplierAccountView }>>
  reconcileConnectionCompletion: (request: CompleteSupplierConnectionRequest) => Promise<Readonly<{ account: SupplierAccountView }>>
  reconcileConnectionCompletionBySessionId: (request: ReconcileConnectionCompletionBySessionIdRequest) => Promise<Readonly<{ account: SupplierAccountView }>>
  refreshHealth: (request: RefreshSupplierHealthRequest) => Promise<Extract<RefreshHealthResult, { status: 'checked' }>>
  refreshHealthByAccountId: (request: RefreshHealthByAccountIdRequest) => Promise<RefreshHealthByAccountIdResult>
  listAccountViews: (supplierUserId: string) => Promise<readonly SupplierAccountView[]>
}>

type SupplierServiceDependencies = Readonly<{
  repository: SupplierRepository
  connector: SupplierConnector
  authorizationUrlPolicy?: ConnectorAuthorizationUrlPolicy
}>

const defaultAuthorizationUrlPolicy = Object.freeze({
  allowedEntries: Object.freeze([]),
})

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const expectedCompletionConnectorType = 'cliproxy_sidecar'
const connectorSessionRefMaxLength = 512
const completionConnectorRefMaxLength = 512
const completionAccountLabelMaxLength = 256
const supplierAccountIdMaxLength = 256
const connectorSessionRefControlCharacterPattern = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const supplierAccountIdDisallowedCharacterPattern = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const isoTimestampWithOffsetPattern =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.(?<fraction>\d{1,9}))?(?<offset>Z|[+-]\d{2}:\d{2})$/
const safeMessageControlAndFormatCharacterClass = '\\p{Cc}\\p{Cf}'
const safeMessageSeparatorAndWhitespaceCharacterClass = '\\p{Z}\\s'
const safeMessageBoundaryDisallowedCharacterPattern = new RegExp(
  `(?:^[${safeMessageControlAndFormatCharacterClass}${safeMessageSeparatorAndWhitespaceCharacterClass}]+|[${safeMessageControlAndFormatCharacterClass}${safeMessageSeparatorAndWhitespaceCharacterClass}]+$)`,
  'gu',
)
const safeMessageAliasSplitDisallowedCharacterPattern = new RegExp(
  `[${safeMessageControlAndFormatCharacterClass}${safeMessageSeparatorAndWhitespaceCharacterClass}_-]+`,
  'gu',
)
const safeMessageSplitAliasCanonicalEntries = Object.freeze([
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'refresh-token',
  'authorization',
  'authorizationHeader',
  'cookie',
  'set-cookie',
  'setCookie',
  'set_cookie',
  'api_key',
  'apiKey',
  'api-key',
  'x_api_key',
  'xApiKey',
  'x-api-key',
  'id_token',
  'idToken',
  'id-token',
  'client_secret',
  'clientSecret',
  'client-secret',
  'token',
  'secret',
  'connector_account_ref',
  'connectorAccountRef',
  'connector-account-ref',
  'encrypted_credential_ref',
  'encryptedCredentialRef',
  'encrypted-credential-ref',
  'credential_ref',
  'credentialRef',
  'credential-ref',
  'connector_session_ref',
  'connectorSessionRef',
  'connector-session-ref',
  'completion_reservation_token',
  'completionReservationToken',
  'completion-reservation-token',
  'completionReservedUntil',
  'completion_reserved_until',
  'completion-reserved-until',
])
const safeMessageSplitAliasCanonicalMap: ReadonlyMap<string, string> = buildSafeMessageSplitAliasCanonicalMap(
  safeMessageSplitAliasCanonicalEntries,
)
const safeMessageDetectionKeyCandidatePattern = new RegExp(
  `(^|[^A-Za-z0-9_-])([A-Za-z0-9_${safeMessageControlAndFormatCharacterClass}${safeMessageSeparatorAndWhitespaceCharacterClass}-]+)(\\s*[:=])`,
  'giu',
)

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
        throw toSafeConnectorError(result)
      }

      assertConnectorResultHasNoFinancialTruth(result)
      const safeStartedConnection = toStartedConnectionView(result)
      assertSafeStartedConnectionResult(safeStartedConnection)
      assertSafeConnectorAuthorizationUrl(safeStartedConnection.authorizationUrl, authorizationUrlPolicy)

      await dependencies.repository.createConnectorSession({
        id: randomUUID(),
        supplierUserId: request.supplierUserId,
        provider: safeStartedConnection.provider,
        connectorType: safeStartedConnection.connectorType,
        connectorSessionRef: safeStartedConnection.connectorSessionRef,
        authorizationUrl: safeStartedConnection.authorizationUrl,
        expiresAt: safeStartedConnection.expiresAt,
      })

      return safeStartedConnection
    },
    completeConnection: async (request) => {
      assertValidConnectorSessionRef(request.connectorSessionRef)
      const session = await dependencies.repository.reserveConnectorSession(request.connectorSessionRef, request.supplierUserId, request.provider)

      return completeReservedConnection(dependencies.repository, dependencies.connector, request, session)
    },
    reconcileConnectionCompletion: async (request) => {
      assertValidConnectorSessionRef(request.connectorSessionRef)
      const session = await dependencies.repository.reserveUnknownConnectorSession(request.connectorSessionRef, request.supplierUserId, request.provider)

      return completeReservedConnection(dependencies.repository, dependencies.connector, request, session)
    },
    reconcileConnectionCompletionBySessionId: async (request) => {
      assertValidConnectorSessionId(request.connectorSessionId)
      const session = await dependencies.repository.reserveUnknownConnectorSessionById(request.connectorSessionId)

      return completeReservedConnection(
        dependencies.repository,
        dependencies.connector,
        {
          supplierUserId: session.supplierUserId,
          provider: session.provider,
          connectorSessionRef: session.connectorSessionRef,
        },
        session,
      )
    },
    refreshHealth: async (request) => {
      assertValidSupplierAccountIdForUserScopedLookup(request.supplierAccountId)
      const account = await dependencies.repository.findSupplierAccountById(request.supplierAccountId)

      if (!account || account.supplierUserId !== request.supplierUserId) {
        throw new Error('supplier_account_not_found')
      }

      const refreshed = await refreshAccountHealth(dependencies.repository, dependencies.connector, account)

      return refreshed.health
    },
    refreshHealthByAccountId: async (request) => {
      assertValidSupplierAccountIdForLookup(request.supplierAccountId)
      const account = await dependencies.repository.findSupplierAccountById(request.supplierAccountId)

      if (!account) {
        throw new Error('supplier_account_not_found')
      }

      const refreshed = await refreshAccountHealth(dependencies.repository, dependencies.connector, account)

      return Object.freeze({
        account: refreshed.account,
        ...(refreshed.health.safeMessage ? { safeMessage: refreshed.health.safeMessage } : {}),
      })
    },
    listAccountViews: async (supplierUserId) => {
      const accounts = await dependencies.repository.listSupplierAccountsByUserId(supplierUserId)

      return Object.freeze(accounts.map((account) => toSupplierAccountView(account)))
    },
  })
}

async function completeReservedConnection(
  repository: SupplierRepository,
  connector: SupplierConnector,
  request: CompleteSupplierConnectionRequest,
  session: Awaited<ReturnType<SupplierRepository['reserveConnectorSession']>>,
): Promise<Readonly<{ account: SupplierAccountView }>> {
  const completionReservationToken = requireCompletionReservationToken(session.completionReservationToken)
  let result: Awaited<ReturnType<SupplierConnector['completeConnection']>>

  try {
    result = await connector.completeConnection(request)
  } catch (error) {
    if (isConnectorCompletionNotCompletedOutcome(error)) {
      return await markConnectorSessionCompletionRetryable(repository, session.id, completionReservationToken, toSafeConnectorError(error))
    }

    if (isConnectorCompletionUnknownOutcome(error)) {
      return await markConnectorSessionCompletionUnknown(repository, session.id, completionReservationToken, toSafeConnectorError(error))
    }

    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, toSafeConnectorError(error))
  }

  if (result.status === 'unavailable') {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, toSafeConnectorError(result))
  }

  try {
    assertConnectorResultHasNoFinancialTruth(result)
  } catch (error) {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, toSafeConnectorError(error))
  }

  if (result.provider !== request.provider || result.connectorType !== expectedCompletionConnectorType) {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, new Error('supplier_connector_operation_failed'))
  }

  if (!isValidCompletedConnectionTextRef(result.connectorAccountRef, completionConnectorRefMaxLength)) {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, new Error('supplier_connector_operation_failed'))
  }

  if (!isValidCompletedConnectionTextRef(result.encryptedCredentialRef, completionConnectorRefMaxLength)) {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, new Error('supplier_connector_operation_failed'))
  }

  if (!isValidCompletedConnectionTextRef(result.accountLabel, completionAccountLabelMaxLength)) {
    return await markConnectorSessionFailed(repository, session.id, completionReservationToken, new Error('supplier_connector_operation_failed'))
  }

  try {
    const account = await repository.finalizeConnection({
      connectorSessionId: session.id,
      completionReservationToken,
      account: {
        id: randomUUID(),
        supplierUserId: request.supplierUserId,
        provider: result.provider,
        planTier: normalizeSupplierPlanTier(result.planTier),
        accountLabel: result.accountLabel,
        connectorType: result.connectorType,
        authId: result.connectorAccountRef,
        connectorAccountRef: result.connectorAccountRef,
        encryptedCredentialRef: result.encryptedCredentialRef,
        status: 'connected',
      },
    })

    return Object.freeze({ account: toSupplierAccountView(account) })
  } catch (error) {
    return await markConnectorSessionCompletionUnknown(repository, session.id, completionReservationToken, toSafeConnectorError(error))
  }
}

async function markConnectorSessionCompletionUnknown(
  repository: SupplierRepository,
  connectorSessionId: string,
  completionReservationToken: string,
  cause: unknown,
): Promise<never> {
  try {
    await repository.markConnectorSessionCompletionUnknown(connectorSessionId, completionReservationToken)
  } catch (cleanupError) {
    throw combineFailureWithCleanupError(cause, cleanupError)
  }

  throw normalizeError(cause)
}

async function markConnectorSessionCompletionRetryable(
  repository: SupplierRepository,
  connectorSessionId: string,
  completionReservationToken: string,
  cause: unknown,
): Promise<never> {
  try {
    await repository.markConnectorSessionCompletionRetryable(connectorSessionId, completionReservationToken)
  } catch (cleanupError) {
    throw combineFailureWithCleanupError(cause, cleanupError)
  }

  throw normalizeError(cause)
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

async function refreshAccountHealth(
  repository: SupplierRepository,
  connector: SupplierConnector,
  account: SupplierAccountRecord,
): Promise<Readonly<{ account: SupplierAccountView; health: Extract<RefreshHealthResult, { status: 'checked' }> }>> {
  assertSupplierStatusTransition(account.status, 'health_checking')

  try {
    await repository.markSupplierHealthChecking(account.id, account.status)
  } catch (error) {
    if (error instanceof Error && error.message === SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR) {
      throw new Error('invalid_supplier_status_transition')
    }

    throw error
  }

  let result: Extract<RefreshHealthResult, { status: 'checked' }>

  try {
    const connectorResult = await connector.refreshHealth({
      supplierAccountId: account.id,
      connectorAccountRef: account.connectorAccountRef,
      provider: account.provider,
    })

    if (connectorResult.status === 'unavailable') {
      throw toSafeConnectorError(connectorResult)
    }

    assertConnectorResultHasNoFinancialTruth(connectorResult)
    result = connectorResult
  } catch (error) {
    return await markSupplierHealthFailed(repository, account, toSafeConnectorError(error))
  }

  const safeHealth = toRefreshHealthView(result)
  const nextStatus = getStatusForHealth(result.healthState)

  try {
    assertSupplierStatusTransition('health_checking', nextStatus)

    const updatedAccount = await repository.updateSupplierHealth({
      id: account.id,
      expectedStatus: 'health_checking',
      status: nextStatus,
      healthState: result.healthState,
      checkedAt: result.checkedAt,
      lastTokenRefreshAt: result.lastTokenRefreshAt,
      cooldownUntil: result.cooldownUntil,
    })

    return Object.freeze({
      account: toSupplierAccountView(updatedAccount),
      health: safeHealth,
    })
  } catch (error) {
    if (error instanceof Error && error.message === SUPPLIER_REPOSITORY_EXPECTED_ROW_ERROR) {
      throw new Error('invalid_supplier_status_transition')
    }

    return await markSupplierHealthFailed(repository, account, toSafeConnectorError(error))
  }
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
  const safeCleanupError = toSafeCleanupError(cleanupError)

  if (normalizedCause.message === safeCleanupError.message) {
    return normalizedCause
  }

  return new AggregateError([normalizedCause, safeCleanupError], 'supplier_cleanup_failed_after_operation_error')
}

function toSafeConnectorError(error: unknown): Error {
  void error

  return new Error('supplier_connector_operation_failed')
}

function toSafeCleanupError(error: unknown): Error {
  void error

  return new Error('supplier_cleanup_operation_failed')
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

function isConnectorCompletionNotCompletedOutcome(error: unknown): boolean {
  return hasErrorInChain(error, ConnectorCompletionNotCompletedError)
}

function isConnectorCompletionUnknownOutcome(error: unknown): boolean {
  return hasErrorInChain(error, ConnectorCompletionUnknownError)
}

function hasErrorInChain(error: unknown, errorConstructor: new () => Error): boolean {
  const maxNodes = 32
  const nodesToVisit: readonly unknown[] = Object.freeze([error])
  const visitedNodes = new Set<unknown>()
  let pendingNodes: readonly unknown[] = nodesToVisit
  let inspectedNodeCount = 0

  while (pendingNodes.length > 0 && inspectedNodeCount < maxNodes) {
    const currentNode = pendingNodes[0]
    pendingNodes = pendingNodes.slice(1)

    if (visitedNodes.has(currentNode)) {
      continue
    }

    visitedNodes.add(currentNode)
    inspectedNodeCount += 1

    if (currentNode instanceof errorConstructor) {
      return true
    }

    if (!(currentNode instanceof Error)) {
      continue
    }

    const causeNode = currentNode.cause
    if (causeNode !== undefined) {
      pendingNodes = Object.freeze([...pendingNodes, causeNode])
    }

    if (currentNode instanceof AggregateError) {
      pendingNodes = Object.freeze([...pendingNodes, ...currentNode.errors])
    }
  }

  return false
}

function transitionTargets(...targets: readonly SupplierAccountStatus[]): readonly SupplierAccountStatus[] {
  return Object.freeze([...targets])
}

function assertValidConnectorSessionRef(connectorSessionRef: string): void {
  if (connectorSessionRef.trim().length === 0) {
    throw new Error('supplier_connector_session_not_found')
  }

  if (connectorSessionRef.length > connectorSessionRefMaxLength) {
    throw new Error('supplier_connector_session_not_found')
  }

  if (connectorSessionRefControlCharacterPattern.test(connectorSessionRef)) {
    throw new Error('supplier_connector_session_not_found')
  }
}

function assertValidConnectorSessionId(connectorSessionId: string): void {
  if (!uuidPattern.test(connectorSessionId)) {
    throw new Error('supplier_connector_session_not_found')
  }
}

function assertSafeStartedConnectionResult(result: StartedConnectionResult): void {
  if (!isValidStartedConnectionTextRef(result.connectorSessionRef, connectorSessionRefMaxLength)) {
    throw new Error('supplier_connector_operation_failed')
  }

  if (!isValidIsoTimestampWithOffset(result.expiresAt)) {
    throw new Error('supplier_connector_operation_failed')
  }
}

function isValidStartedConnectionTextRef(value: unknown, maxLength: number): boolean {
  if (typeof value !== 'string') {
    return false
  }

  if (value.trim().length === 0) {
    return false
  }

  if (value.length > maxLength) {
    return false
  }

  if (connectorSessionRefControlCharacterPattern.test(value)) {
    return false
  }

  return true
}

function isValidIsoTimestampWithOffset(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false
  }

  const timestampMatch = isoTimestampWithOffsetPattern.exec(value)

  if (!timestampMatch?.groups) {
    return false
  }

  const year = Number(timestampMatch.groups.year)
  const month = Number(timestampMatch.groups.month)
  const day = Number(timestampMatch.groups.day)
  const hour = Number(timestampMatch.groups.hour)
  const minute = Number(timestampMatch.groups.minute)
  const second = Number(timestampMatch.groups.second)
  const offset = timestampMatch.groups.offset

  if (month < 1 || month > 12) {
    return false
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return false
  }

  if (!isValidDayOfMonth(year, month, day)) {
    return false
  }

  if (offset !== 'Z') {
    const offsetHours = Number(offset.slice(1, 3))
    const offsetMinutes = Number(offset.slice(4, 6))

    if (offsetHours > 23 || offsetMinutes > 59) {
      return false
    }
  }

  return true
}

function isValidDayOfMonth(year: number, month: number, day: number): boolean {
  if (day < 1) {
    return false
  }

  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate()

  return day <= maxDay
}

function isValidCompletedConnectionTextRef(value: unknown, maxLength: number): boolean {
  if (typeof value !== 'string') {
    return false
  }

  if (value.trim().length === 0) {
    return false
  }

  if (value.length > maxLength) {
    return false
  }

  if (connectorSessionRefControlCharacterPattern.test(value)) {
    return false
  }

  return true
}

function assertValidSupplierAccountIdForLookup(supplierAccountId: string): void {
  if (!uuidPattern.test(supplierAccountId)) {
    throw new Error('supplier_account_not_found')
  }
}

function assertValidSupplierAccountIdForUserScopedLookup(supplierAccountId: string): void {
  if (supplierAccountId.trim().length === 0) {
    throw new Error('supplier_account_not_found')
  }

  if (supplierAccountId !== supplierAccountId.trim()) {
    throw new Error('supplier_account_not_found')
  }

  if (supplierAccountId.length > supplierAccountIdMaxLength) {
    throw new Error('supplier_account_not_found')
  }

  if (supplierAccountIdDisallowedCharacterPattern.test(supplierAccountId)) {
    throw new Error('supplier_account_not_found')
  }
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
    planTier: account.planTier,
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

function toStartedConnectionView(result: StartedConnectionResult): StartedConnectionResult {
  return Object.freeze({
    status: result.status,
    connectorType: result.connectorType,
    provider: result.provider,
    authorizationUrl: result.authorizationUrl,
    connectorSessionRef: result.connectorSessionRef,
    expiresAt: result.expiresAt,
  })
}

function toRefreshHealthView(result: Extract<RefreshHealthResult, { status: 'checked' }>): Extract<RefreshHealthResult, { status: 'checked' }> {
  const safeMessage = normalizeSafeMessage(result.safeMessage)

  return Object.freeze({
    status: result.status,
    healthState: result.healthState,
    supportedModels: Object.freeze([...result.supportedModels]),
    checkedAt: result.checkedAt,
    lastTokenRefreshAt: result.lastTokenRefreshAt,
    cooldownUntil: result.cooldownUntil,
    ...(safeMessage ? { safeMessage } : {}),
  })
}

function normalizeSafeMessage(rawSafeMessage: string | undefined): string | undefined {
  if (!rawSafeMessage) {
    return undefined
  }

  const boundaryNormalizedSafeMessage = rawSafeMessage.replace(safeMessageBoundaryDisallowedCharacterPattern, '').trim()

  if (boundaryNormalizedSafeMessage.length === 0) {
    return undefined
  }

  const scrubbedBoundaryNormalizedSafeMessage = scrubSafeConnectorMessage(boundaryNormalizedSafeMessage)
  const detectionNormalizedSafeMessage = normalizeSafeMessageSplitAliases(boundaryNormalizedSafeMessage)

  if (detectionNormalizedSafeMessage.length === 0) {
    return scrubbedBoundaryNormalizedSafeMessage
  }

  const scrubbedDetectionNormalizedSafeMessage = scrubSafeConnectorMessage(detectionNormalizedSafeMessage)

  if (scrubbedDetectionNormalizedSafeMessage !== detectionNormalizedSafeMessage) {
    return scrubbedDetectionNormalizedSafeMessage
  }

  return scrubbedBoundaryNormalizedSafeMessage
}

function normalizeSafeMessageSplitAliases(message: string): string {
  return message.replace(safeMessageDetectionKeyCandidatePattern, (match, prefix: string, rawKey: string, separator: string) => {
    const canonicalAlias = safeMessageSplitAliasCanonicalMap.get(canonicalizeSplitAlias(rawKey))

    if (!canonicalAlias) {
      return match
    }

    return `${prefix}${canonicalAlias}${separator}`
  })
}

function buildSafeMessageSplitAliasCanonicalMap(aliases: readonly string[]): ReadonlyMap<string, string> {
  const canonicalMap = new Map<string, string>()

  for (const alias of aliases) {
    const canonicalKey = canonicalizeSplitAlias(alias)

    if (!canonicalMap.has(canonicalKey)) {
      canonicalMap.set(canonicalKey, alias)
    }
  }

  return canonicalMap
}

function canonicalizeSplitAlias(value: string): string {
  return value.replace(safeMessageAliasSplitDisallowedCharacterPattern, '').toLowerCase()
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
