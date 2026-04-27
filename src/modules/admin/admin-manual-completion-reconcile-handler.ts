import { z } from 'zod'
import { NextResponse, type NextRequest } from 'next/server'

import {
  emitAdminManualAuditEvent,
  type AdminManualAuditDependencies,
  type AdminManualAuditEvent,
} from '@/modules/admin/admin-manual-audit-event'
import {
  createAdminManualFailureResponse,
  createAdminManualSuccessResponse,
  type AdminManualFailureResponse,
  type AdminManualSuccessResponse,
} from '@/modules/admin/admin-manual-response-envelope'
import {
  adminManualSafeSupplierAccountSuccessDataSchema,
  type AdminManualSafeSupplierAccountSuccessData,
} from '@/modules/admin/admin-manual-safe-account-response'
import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'

const connectorSessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const requestBodySchema = z.strictObject({
  connectorSessionId: z.string().regex(connectorSessionIdPattern),
})

type ManualCompletionReconcileErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'rate_limited'
  | 'supplier_connector_operation_failed'
  | 'supplier_connector_session_not_found'
  | 'invalid_supplier_status_transition'

type ManualCompletionReconcileSuccessData = AdminManualSafeSupplierAccountSuccessData

type ManualCompletionReconcileSuccessResponse = AdminManualSuccessResponse<ManualCompletionReconcileSuccessData>

type ManualCompletionReconcileErrorResponse = AdminManualFailureResponse<ManualCompletionReconcileErrorCode>

type ManualCompletionReconcileRequest = z.infer<typeof requestBodySchema>

type ManualCompletionReconcileAuditEvent = AdminManualAuditEvent &
  Readonly<{
    action: 'admin_manual_completion_reconcile'
    errorCode?: ManualCompletionReconcileErrorCode
  }>

type ManualCompletionReconcileAuditDependencies = AdminManualAuditDependencies<ManualCompletionReconcileAuditEvent>

type ManualCompletionReconcileHandlerDependencies = ManualCompletionReconcileAuditDependencies &
  Readonly<{
    adminTriggerToken: string | undefined
    reconcileConnectionCompletionBySessionId: (request: Readonly<{ connectorSessionId: string }>) => Promise<unknown>
    shouldAllowManualReconcileRequest?: (request: Readonly<{ connectorSessionId: string }>) => Promise<boolean> | boolean
  }>

export function createAdminManualCompletionReconcileHandler(dependencies: ManualCompletionReconcileHandlerDependencies) {
  return async function handleAdminManualCompletionReconcile(request: NextRequest): Promise<NextResponse> {
    const authorizationResult = verifyAdminRouteAuthorization({
      authorizationHeader: request.headers.get('authorization') ?? undefined,
      adminTriggerToken: dependencies.adminTriggerToken,
    })

    if (!authorizationResult.ok) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'unauthorized',
        errorCode: 'unauthorized',
      })

      return NextResponse.json(authorizationResult.response, { status: 401 })
    }

    const parsedRequest = await parseRequestBody(request)

    if (!parsedRequest.ok) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'invalid_request',
        errorCode: 'invalid_request',
      })

      return NextResponse.json(createFailureResponse('invalid_request'), { status: 400 })
    }

    const requestBody: ManualCompletionReconcileRequest = parsedRequest.value

    if (dependencies.shouldAllowManualReconcileRequest) {
      const shouldAllow = await dependencies.shouldAllowManualReconcileRequest({ connectorSessionId: requestBody.connectorSessionId })

      if (!shouldAllow) {
        await emitAuditEvent(dependencies, {
          action: 'admin_manual_completion_reconcile',
          result: 'rate_limited',
          targetConnectorSessionId: requestBody.connectorSessionId,
          errorCode: 'rate_limited',
        })

        return NextResponse.json(createFailureResponse('rate_limited'), { status: 429 })
      }
    }

    try {
      const result = await dependencies.reconcileConnectionCompletionBySessionId({
        connectorSessionId: requestBody.connectorSessionId,
      })

      const safeData = adminManualSafeSupplierAccountSuccessDataSchema.parse(result)

      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'succeeded',
        targetConnectorSessionId: requestBody.connectorSessionId,
      })

      return NextResponse.json(createSuccessResponse(safeData), { status: 200 })
    } catch (error) {
      const mappedError = mapServiceError(error)

      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'failed',
        targetConnectorSessionId: requestBody.connectorSessionId,
        errorCode: mappedError.error,
      })

      return NextResponse.json(createFailureResponse(mappedError.error), { status: mappedError.status })
    }
  }
}

async function parseRequestBody(
  request: NextRequest,
): Promise<Readonly<{ ok: true; value: ManualCompletionReconcileRequest }> | Readonly<{ ok: false }>> {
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

function mapServiceError(error: unknown): Readonly<{ status: number; error: ManualCompletionReconcileErrorCode }> {
  if (error instanceof Error) {
    if (error.message === 'supplier_connector_session_not_found') {
      return Object.freeze({ status: 404, error: 'supplier_connector_session_not_found' })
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

function createSuccessResponse(data: ManualCompletionReconcileSuccessData): ManualCompletionReconcileSuccessResponse {
  return createAdminManualSuccessResponse(data)
}

function createFailureResponse(error: ManualCompletionReconcileErrorCode): ManualCompletionReconcileErrorResponse {
  return createAdminManualFailureResponse(error)
}

async function emitAuditEvent(
  dependencies: ManualCompletionReconcileHandlerDependencies,
  event: ManualCompletionReconcileAuditEvent,
): Promise<void> {
  await emitAdminManualAuditEvent(dependencies, event)
}
