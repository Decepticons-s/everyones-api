import type { ConnectorChatMessage, ConnectorStreamEvent, ConnectorToolConfig } from '@/modules/connector/supplier-connector'

import { createStructuredLog } from '@/modules/observability/logger'

import type { SupplierRepository } from './supplier-repository'
import type { SupplierStreamingService } from './supplier-streaming-service'

export type InternalGatewayStreamingRequest = Readonly<{
  supplierUserId: string
  supplierAccountId: string
  authId: string
  executionSessionId: string
  buyerUserId?: string
  buyerApiKeyId?: string
  selectedTier?: string
  model: string
  messages: readonly ConnectorChatMessage[]
  toolConfig?: ConnectorToolConfig
}>

export type SupplierGatewayLifecycleService = Readonly<{
  executeInternalStreamingRequest: (request: InternalGatewayStreamingRequest) => AsyncIterable<ConnectorStreamEvent>
}>

export type BillingCallbackInput = Readonly<{
  inputTokens: number
  outputTokens: number
  supplierUserId: string
  gatewayRequestId: string
  model: string
  selectedTier: string
}>

type SupplierGatewayLifecycleDependencies = Readonly<{
  repository: Pick<
    SupplierRepository,
    | 'findSupplierAccountById'
    | 'createGatewayRequest'
    | 'completeGatewayRequest'
    | 'setGatewayRequestUpstreamRequestId'
    | 'failGatewayRequest'
    | 'abortGatewayRequest'
    | 'createRouteAttempt'
    | 'completeRouteAttempt'
    | 'failRouteAttempt'
    | 'abortRouteAttempt'
    | 'appendUsageEvent'
  >
  streamingService: Pick<SupplierStreamingService, 'executeStreamingRequest'>
  onBillingRequired?: (input: BillingCallbackInput) => Promise<void>
  onSupplierPayoutRequired?: (input: BillingCallbackInput) => Promise<void>
  now?: () => string
  createId?: () => string
}>

const INVALID_REQUEST_ERROR = 'supplier_account_not_found'
const CONNECTOR_OPERATION_FAILED_ERROR = 'supplier_connector_operation_failed'
const REDACTED_VALUE = '[redacted]'
const MAX_UPSTREAM_REQUEST_ID_LENGTH = 256
const MAX_FAILURE_CODE_LENGTH = 128
const MAX_SAFE_MESSAGE_LENGTH = 512
const MAX_USAGE_VALUE = 1_000_000_000
const UPSTREAM_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/
const FAILURE_CODE_PATTERN = /^[a-z0-9_:-]+$/

export function createSupplierGatewayLifecycleService(dependencies: SupplierGatewayLifecycleDependencies): SupplierGatewayLifecycleService {
  const now = dependencies.now ?? (() => new Date().toISOString())
  const createId = dependencies.createId ?? (() => crypto.randomUUID())

  return Object.freeze({
    executeInternalStreamingRequest: async function* (request: InternalGatewayStreamingRequest): AsyncIterable<ConnectorStreamEvent> {
      const account = await dependencies.repository.findSupplierAccountById(request.supplierAccountId)

      if (!account || account.supplierUserId !== request.supplierUserId || account.authId !== request.authId) {
        throw new Error(INVALID_REQUEST_ERROR)
      }

      const gatewayRequestId = createId()
      const routeAttemptId = createId()
      const startedAt = now()
      const selectedTier = request.selectedTier ?? 'plus'

      await dependencies.repository.createGatewayRequest({
        id: gatewayRequestId,
        supplierUserId: request.supplierUserId,
        supplierAccountId: request.supplierAccountId,
        buyerUserId: request.buyerUserId ?? null,
        buyerApiKeyId: request.buyerApiKeyId ?? null,
        selectedTier,
        selectedAuthId: request.authId,
        executionSessionId: request.executionSessionId,
        provider: account.provider,
        model: request.model,
        startedAt,
      })

      await dependencies.repository.createRouteAttempt({
        id: routeAttemptId,
        gatewayRequestId,
        connectorType: account.connectorType,
        routedAt: startedAt,
      })

      await dependencies.repository.appendUsageEvent({
        id: createId(),
        gatewayRequestId,
        routeAttemptId,
        eventType: 'request_started',
        occurredAt: startedAt,
        payload: Object.freeze({}),
      })

      await dependencies.repository.appendUsageEvent({
        id: createId(),
        gatewayRequestId,
        routeAttemptId,
        eventType: 'routed',
        occurredAt: startedAt,
        payload: Object.freeze({
          attemptNumber: 1,
          routeReason: 'initial_attempt',
          retryEligible: true,
        }),
      })

      let hasPersistedFirstToken = false
      let hasTerminalState = false
      let didStreamThrow = false
      let didStreamCompleteNaturally = false
      let capturedBillingUsage: Readonly<{ inputTokens: number; outputTokens: number }> | null = null

      try {
        for await (const event of dependencies.streamingService.executeStreamingRequest(request)) {
          if (hasTerminalState) {
            break
          }

          if (event.type === 'first_token' && !hasPersistedFirstToken) {
            hasPersistedFirstToken = true
            const upstreamRequestId = sanitizeUpstreamRequestId(event.upstreamRequestId)

            await dependencies.repository.setGatewayRequestUpstreamRequestId(
              Object.freeze({
                gatewayRequestId,
                supplierUserId: request.supplierUserId,
                supplierAccountId: request.supplierAccountId,
                upstreamRequestId: upstreamRequestId === REDACTED_VALUE ? null : upstreamRequestId,
              }),
            )
            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'first_token',
              occurredAt: event.occurredAt,
              payload: Object.freeze({ upstreamRequestId }),
            })
          }

          if (event.type === 'usage_received') {
            const inputTokens = sanitizeUsageValue(event.usage.inputTokens)
            const outputTokens = sanitizeUsageValue(event.usage.outputTokens)
            capturedBillingUsage = Object.freeze({ inputTokens, outputTokens })

            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'usage_received',
              occurredAt: event.occurredAt,
              payload: Object.freeze({
                inputTokens,
                outputTokens,
                billableUnits: sanitizeUsageValue(event.usage.billableUnits),
              }),
            })
          }

          if (event.type === 'completed') {
            if (dependencies.onBillingRequired && capturedBillingUsage === null) {
              await dependencies.repository.appendUsageEvent({
                id: createId(),
                gatewayRequestId,
                routeAttemptId,
                eventType: 'upstream_failed',
                occurredAt: event.occurredAt,
                payload: Object.freeze({
                  attemptNumber: 1,
                  routeReason: 'initial_attempt',
                  retryEligible: false,
                  retryable: false,
                  afterFirstToken: hasPersistedFirstToken,
                  failureCode: 'billing_usage_missing',
                  safeMessage: 'billing usage missing',
                }),
              })
              await dependencies.repository.failRouteAttempt(routeAttemptId, event.occurredAt)
              await dependencies.repository.failGatewayRequest(gatewayRequestId, event.occurredAt)
              hasTerminalState = true
              yield Object.freeze({
                type: 'upstream_failed' as const,
                occurredAt: event.occurredAt,
                retryable: false,
                afterFirstToken: hasPersistedFirstToken,
                failureCode: 'billing_usage_missing',
                safeMessage: 'billing usage missing',
              })
              continue
            }

            if (capturedBillingUsage !== null && dependencies.onBillingRequired) {
              const billingInput = Object.freeze({
                inputTokens: capturedBillingUsage.inputTokens,
                outputTokens: capturedBillingUsage.outputTokens,
                supplierUserId: request.supplierUserId,
                gatewayRequestId,
                model: request.model,
                selectedTier,
              })

              try {
                await dependencies.onBillingRequired(billingInput)
              } catch {
                await dependencies.repository.appendUsageEvent({
                  id: createId(),
                  gatewayRequestId,
                  routeAttemptId,
                  eventType: 'upstream_failed',
                  occurredAt: event.occurredAt,
                  payload: Object.freeze({
                    attemptNumber: 1,
                    routeReason: 'initial_attempt',
                    retryEligible: false,
                    retryable: false,
                    afterFirstToken: true,
                    failureCode: 'billing_failed',
                    safeMessage: 'billing failed',
                  }),
                })
                await dependencies.repository.failRouteAttempt(routeAttemptId, event.occurredAt)
                await dependencies.repository.failGatewayRequest(gatewayRequestId, event.occurredAt)
                hasTerminalState = true
                yield Object.freeze({
                  type: 'upstream_failed' as const,
                  occurredAt: event.occurredAt,
                  retryable: false,
                  afterFirstToken: true,
                  failureCode: 'billing_failed',
                  safeMessage: 'billing failed',
                })
                continue
              }
            }

            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'completed',
              occurredAt: event.occurredAt,
              payload: Object.freeze({}),
            })
            await dependencies.repository.completeRouteAttempt(routeAttemptId, event.occurredAt)
            await dependencies.repository.completeGatewayRequest(gatewayRequestId, event.occurredAt)
            if (capturedBillingUsage !== null && dependencies.onSupplierPayoutRequired) {
              try {
                await dependencies.onSupplierPayoutRequired(
                  Object.freeze({
                    inputTokens: capturedBillingUsage.inputTokens,
                    outputTokens: capturedBillingUsage.outputTokens,
                    supplierUserId: request.supplierUserId,
                    gatewayRequestId,
                    model: request.model,
                    selectedTier,
                  }),
                )
              } catch {
                writeSupplierPayoutFailureTelemetry(gatewayRequestId, routeAttemptId)
              }
            }
            hasTerminalState = true
          }

          if (event.type === 'upstream_failed') {
            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'upstream_failed',
              occurredAt: event.occurredAt,
              payload: Object.freeze({
                attemptNumber: 1,
                routeReason: 'initial_attempt',
                retryEligible: event.retryable && !event.afterFirstToken,
                retryable: event.retryable,
                afterFirstToken: event.afterFirstToken,
                failureCode: sanitizeFailureCode(event.failureCode),
                safeMessage: sanitizeSafeMessage(event.safeMessage),
              }),
            })
            await dependencies.repository.failRouteAttempt(routeAttemptId, event.occurredAt)
            await dependencies.repository.failGatewayRequest(gatewayRequestId, event.occurredAt)
            hasTerminalState = true
          }

          yield event
        }
        didStreamCompleteNaturally = true
      } catch {
        didStreamThrow = true
        if (!hasTerminalState) {
          const failedAt = now()

          try {
            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'upstream_failed',
              occurredAt: failedAt,
              payload: Object.freeze({
                attemptNumber: 1,
                routeReason: 'initial_attempt',
                retryEligible: false,
                retryable: false,
                afterFirstToken: hasPersistedFirstToken,
                failureCode: 'stream_iteration_failed',
                safeMessage: 'stream iteration failed',
              }),
            })
          } catch {
            // Best-effort persistence only.
          }

          try {
            await dependencies.repository.failRouteAttempt(routeAttemptId, failedAt)
          } catch {
            // Best-effort persistence only.
          }

          try {
            await dependencies.repository.failGatewayRequest(gatewayRequestId, failedAt)
          } catch {
            // Best-effort persistence only.
          }

          throw new Error(CONNECTOR_OPERATION_FAILED_ERROR)
        }
      } finally {
        if (!hasTerminalState && !didStreamThrow && !didStreamCompleteNaturally) {
          const abortedAt = now()

          try {
            await dependencies.repository.appendUsageEvent({
              id: createId(),
              gatewayRequestId,
              routeAttemptId,
              eventType: 'client_aborted',
              occurredAt: abortedAt,
              payload: Object.freeze({}),
            })
          } catch {
            writeClientAbortedPersistenceFailureTelemetry('append_usage_event_failed', gatewayRequestId, routeAttemptId)
          }

          try {
            await dependencies.repository.abortRouteAttempt(routeAttemptId, abortedAt)
          } catch {
            writeClientAbortedPersistenceFailureTelemetry('abort_route_attempt_failed', gatewayRequestId, routeAttemptId)
          }

          try {
            await dependencies.repository.abortGatewayRequest(gatewayRequestId, abortedAt)
          } catch {
            writeClientAbortedPersistenceFailureTelemetry('abort_gateway_request_failed', gatewayRequestId, routeAttemptId)
          }
        }
      }
    },
  })
}

function writeSupplierPayoutFailureTelemetry(gatewayRequestId: string, routeAttemptId: string): void {
  process.stderr.write(
    `${createStructuredLog({
      level: 'warn',
      event: 'supplier_gateway_payout_settlement_failed',
      metadata: Object.freeze({ gatewayRequestId, routeAttemptId }),
    })}\n`,
  )
}

type ClientAbortedPersistenceFailureCode =
  | 'append_usage_event_failed'
  | 'abort_route_attempt_failed'
  | 'abort_gateway_request_failed'

function writeClientAbortedPersistenceFailureTelemetry(
  failureCode: ClientAbortedPersistenceFailureCode,
  gatewayRequestId: string,
  routeAttemptId: string,
): void {
  process.stderr.write(
    `${createStructuredLog({
      level: 'warn',
      event: 'supplier_gateway_client_aborted_persistence_failed',
      metadata: Object.freeze({ failureCode, gatewayRequestId, routeAttemptId }),
    })}\n`,
  )
}

function sanitizeUpstreamRequestId(value: unknown): string {
  if (typeof value !== 'string') {
    return REDACTED_VALUE
  }

  const trimmedValue = value.trim()
  if (trimmedValue.length === 0 || trimmedValue.length > MAX_UPSTREAM_REQUEST_ID_LENGTH || !UPSTREAM_REQUEST_ID_PATTERN.test(trimmedValue)) {
    return REDACTED_VALUE
  }

  return trimmedValue
}

function sanitizeFailureCode(value: unknown): string {
  if (typeof value !== 'string') {
    return 'invalid_failure_code'
  }

  const trimmedValue = value.trim()
  if (trimmedValue.length === 0 || trimmedValue.length > MAX_FAILURE_CODE_LENGTH || !FAILURE_CODE_PATTERN.test(trimmedValue)) {
    return 'invalid_failure_code'
  }

  return trimmedValue
}

function sanitizeSafeMessage(value: unknown): string {
  if (typeof value !== 'string') {
    return 'upstream failure'
  }

  const trimmedValue = value.trim()
  if (trimmedValue.length === 0) {
    return 'upstream failure'
  }

  return trimmedValue.length > MAX_SAFE_MESSAGE_LENGTH ? trimmedValue.slice(0, MAX_SAFE_MESSAGE_LENGTH) : trimmedValue
}

function sanitizeUsageValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0
  }

  const flooredValue = Math.floor(value)
  return flooredValue > MAX_USAGE_VALUE ? MAX_USAGE_VALUE : flooredValue
}
