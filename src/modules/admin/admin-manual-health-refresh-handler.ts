import { z } from 'zod'
import { NextResponse, type NextRequest } from 'next/server'

import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'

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

const supplierAccountIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const requestBodySchema = z.strictObject({
  supplierAccountId: z.string().regex(supplierAccountIdPattern),
})

const safeSupplierAccountViewSchema = z.object({
  id: z.string().min(1),
  supplierUserId: z.string().min(1),
  provider: z.literal('openai'),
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

const safeSuccessDataSchema = z.object({
  account: safeSupplierAccountViewSchema,
})

type ManualHealthRefreshErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'rate_limited'
  | 'supplier_account_not_found'
  | 'invalid_supplier_status_transition'
  | 'supplier_connector_operation_failed'

type ManualHealthRefreshSuccessData = z.infer<typeof safeSuccessDataSchema>

type ManualHealthRefreshSuccessResponse = Readonly<{
  success: true
  data: ManualHealthRefreshSuccessData
  error: null
}>

type ManualHealthRefreshErrorResponse = Readonly<{
  success: false
  data: null
  error: ManualHealthRefreshErrorCode
}>

export type ManualHealthRefreshRequest = z.infer<typeof requestBodySchema>

type ManualHealthRefreshAuditEvent = Readonly<{
  action: 'admin_manual_health_refresh'
  result: 'unauthorized' | 'invalid_request' | 'rate_limited' | 'succeeded' | 'failed'
  targetSupplierAccountId?: string
  errorCode?: ManualHealthRefreshErrorCode
}>

type ManualHealthRefreshAuditFailureEvent = Readonly<{
  action: 'admin_manual_health_refresh'
  failure: 'audit_hook_failed'
  attemptedResult: ManualHealthRefreshAuditEvent['result']
  targetSupplierAccountId?: string
  errorCode?: ManualHealthRefreshErrorCode
}>

type ManualHealthRefreshAuditDependencies = Readonly<{
  onAuditEvent?: (event: ManualHealthRefreshAuditEvent) => Promise<void> | void
  onAuditFailure?: (event: ManualHealthRefreshAuditFailureEvent) => Promise<void> | void
}>

type ManualHealthRefreshExecutorDependencies = ManualHealthRefreshAuditDependencies &
  Readonly<{
    refreshHealthByAccountId: (request: Readonly<{ supplierAccountId: string }>) => Promise<unknown>
  }>

type ManualHealthRefreshPreflightDependencies = ManualHealthRefreshAuditDependencies &
  Readonly<{
    adminTriggerToken: string | undefined
    shouldAllowManualHealthRefreshRequest?: (request: Readonly<{ supplierAccountId: string }>) => Promise<boolean> | boolean
  }>

type ManualHealthRefreshHandlerDependencies = ManualHealthRefreshPreflightDependencies & ManualHealthRefreshExecutorDependencies

export async function preflightAdminManualHealthRefreshRequest(
  request: NextRequest,
  dependencies: ManualHealthRefreshPreflightDependencies,
): Promise<Readonly<{ ok: true; value: ManualHealthRefreshRequest }> | Readonly<{ ok: false; response: NextResponse }>> {
  const authorizationResult = verifyAdminRouteAuthorization({
    authorizationHeader: request.headers.get('authorization') ?? undefined,
    adminTriggerToken: dependencies.adminTriggerToken,
  })

  if (!authorizationResult.ok) {
    await emitAuditEvent(dependencies, {
      action: 'admin_manual_health_refresh',
      result: 'unauthorized',
      errorCode: 'unauthorized',
    })

    return Object.freeze({ ok: false, response: NextResponse.json(authorizationResult.response, { status: 401 }) })
  }

  const parsedRequest = await parseRequestBody(request)

  if (!parsedRequest.ok) {
    await emitAuditEvent(dependencies, {
      action: 'admin_manual_health_refresh',
      result: 'invalid_request',
      errorCode: 'invalid_request',
    })

    return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('invalid_request'), { status: 400 }) })
  }

  if (dependencies.shouldAllowManualHealthRefreshRequest) {
    const shouldAllow = await dependencies.shouldAllowManualHealthRefreshRequest({ supplierAccountId: parsedRequest.value.supplierAccountId })

    if (!shouldAllow) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_health_refresh',
        result: 'rate_limited',
        targetSupplierAccountId: parsedRequest.value.supplierAccountId,
        errorCode: 'rate_limited',
      })

      return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('rate_limited'), { status: 429 }) })
    }
  }

  return Object.freeze({ ok: true, value: parsedRequest.value })
}

export async function executeAdminManualHealthRefresh(
  requestBody: ManualHealthRefreshRequest,
  dependencies: ManualHealthRefreshExecutorDependencies,
): Promise<NextResponse> {
  try {
    const result = await dependencies.refreshHealthByAccountId({
      supplierAccountId: requestBody.supplierAccountId,
    })

    const safeData = safeSuccessDataSchema.parse(result)

    await emitAuditEvent(dependencies, {
      action: 'admin_manual_health_refresh',
      result: 'succeeded',
      targetSupplierAccountId: requestBody.supplierAccountId,
    })

    return NextResponse.json(createSuccessResponse(safeData), { status: 200 })
  } catch (error) {
    const mappedError = mapServiceError(error)

    await emitAuditEvent(dependencies, {
      action: 'admin_manual_health_refresh',
      result: 'failed',
      targetSupplierAccountId: requestBody.supplierAccountId,
      errorCode: mappedError.error,
    })

    return NextResponse.json(createFailureResponse(mappedError.error), { status: mappedError.status })
  }
}

export function createAdminManualHealthRefreshHandler(dependencies: ManualHealthRefreshHandlerDependencies) {
  return async function handleAdminManualHealthRefresh(request: NextRequest): Promise<NextResponse> {
    const preflight = await preflightAdminManualHealthRefreshRequest(request, dependencies)

    if (!preflight.ok) {
      return preflight.response
    }

    return await executeAdminManualHealthRefresh(preflight.value, dependencies)
  }
}

async function parseRequestBody(
  request: NextRequest,
): Promise<Readonly<{ ok: true; value: ManualHealthRefreshRequest }> | Readonly<{ ok: false }>> {
  try {
    const rawBody: unknown = await request.json()
    const parsedBody = requestBodySchema.safeParse(rawBody)

    if (!parsedBody.success) {
      return Object.freeze({ ok: false })
    }

    return Object.freeze({ ok: true, value: parsedBody.data })
  } catch {
    return Object.freeze({ ok: false })
  }
}

function mapServiceError(error: unknown): Readonly<{ status: number; error: ManualHealthRefreshErrorCode }> {
  if (error instanceof Error) {
    if (error.message === 'supplier_account_not_found') {
      return Object.freeze({ status: 404, error: 'supplier_account_not_found' })
    }

    if (error.message === 'invalid_supplier_status_transition') {
      return Object.freeze({ status: 409, error: 'invalid_supplier_status_transition' })
    }

    if (error.message === 'supplier_connector_operation_failed') {
      return Object.freeze({ status: 502, error: 'supplier_connector_operation_failed' })
    }
  }

  return Object.freeze({ status: 502, error: 'supplier_connector_operation_failed' })
}

function createSuccessResponse(data: ManualHealthRefreshSuccessData): ManualHealthRefreshSuccessResponse {
  return Object.freeze({
    success: true,
    data,
    error: null,
  })
}

function createFailureResponse(error: ManualHealthRefreshErrorCode): ManualHealthRefreshErrorResponse {
  return Object.freeze({
    success: false,
    data: null,
    error,
  })
}

async function emitAuditEvent(dependencies: ManualHealthRefreshAuditDependencies, event: ManualHealthRefreshAuditEvent): Promise<void> {
  if (!dependencies.onAuditEvent) {
    return
  }

  try {
    await dependencies.onAuditEvent(event)
  } catch {
    if (!dependencies.onAuditFailure) {
      return
    }

    try {
      await dependencies.onAuditFailure(
        Object.freeze({
          action: event.action,
          failure: 'audit_hook_failed',
          attemptedResult: event.result,
          ...(event.targetSupplierAccountId ? { targetSupplierAccountId: event.targetSupplierAccountId } : {}),
          ...(event.errorCode ? { errorCode: event.errorCode } : {}),
        }),
      )
    } catch {
      return
    }
  }
}
