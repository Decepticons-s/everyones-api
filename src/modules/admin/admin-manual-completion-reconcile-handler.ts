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
  createAdminManualUuidRequestBodySchema,
  parseAdminManualJsonRequestBody,
} from '@/modules/admin/admin-manual-request-body'
import {
  adminManualSafeSupplierAccountSuccessDataSchema,
  type AdminManualSafeSupplierAccountSuccessData,
} from '@/modules/admin/admin-manual-safe-account-response'
import {
  mapAdminManualCompletionReconcileServiceError,
  type AdminManualCompletionReconcileServiceErrorCode,
} from '@/modules/admin/admin-manual-service-error-mapping'
import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'

const requestBodySchema = createAdminManualUuidRequestBodySchema('connectorSessionId')

type ManualCompletionReconcileErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'rate_limited'
  | AdminManualCompletionReconcileServiceErrorCode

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

type ManualCompletionReconcileExecutorDependencies = ManualCompletionReconcileAuditDependencies &
  Readonly<{
    reconcileConnectionCompletionBySessionId: (request: Readonly<{ connectorSessionId: string }>) => Promise<unknown>
  }>

type ManualCompletionReconcilePreflightDependencies = ManualCompletionReconcileAuditDependencies &
  Readonly<{
    adminTriggerToken: string | undefined
    shouldAllowManualReconcileAuthFailure?: () => Promise<boolean> | boolean
    shouldAllowManualReconcileAuthorizedRouteRequest?: () => Promise<boolean> | boolean
    shouldAllowManualReconcileRequest?: (request: Readonly<{ connectorSessionId: string }>) => Promise<boolean> | boolean
  }>

type ManualCompletionReconcileHandlerDependencies = ManualCompletionReconcilePreflightDependencies & ManualCompletionReconcileExecutorDependencies

export async function preflightAdminManualCompletionReconcileRequest(
  request: NextRequest,
  dependencies: ManualCompletionReconcilePreflightDependencies,
): Promise<Readonly<{ ok: true; value: ManualCompletionReconcileRequest }> | Readonly<{ ok: false; response: NextResponse }>> {
  const authorizationResult = verifyAdminRouteAuthorization({
    authorizationHeader: request.headers.get('authorization') ?? undefined,
    adminTriggerToken: dependencies.adminTriggerToken,
  })

  if (!authorizationResult.ok) {
    const shouldAllowAuthFailure = dependencies.shouldAllowManualReconcileAuthFailure
      ? await dependencies.shouldAllowManualReconcileAuthFailure()
      : true

    if (!shouldAllowAuthFailure) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        errorCode: 'rate_limited',
      })

      return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('rate_limited'), { status: 429 }) })
    }

    await emitAuditEvent(dependencies, {
      action: 'admin_manual_completion_reconcile',
      result: 'unauthorized',
      errorCode: 'unauthorized',
    })

    return Object.freeze({ ok: false, response: NextResponse.json(authorizationResult.response, { status: 401 }) })
  }

  if (dependencies.shouldAllowManualReconcileAuthorizedRouteRequest) {
    const shouldAllow = await dependencies.shouldAllowManualReconcileAuthorizedRouteRequest()

    if (!shouldAllow) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        errorCode: 'rate_limited',
      })

      return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('rate_limited'), { status: 429 }) })
    }
  }

  const parsedRequest = await parseRequestBody(request)

  if (!parsedRequest.ok) {
    await emitAuditEvent(dependencies, {
      action: 'admin_manual_completion_reconcile',
      result: 'invalid_request',
      errorCode: 'invalid_request',
    })

    return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('invalid_request'), { status: 400 }) })
  }

  if (dependencies.shouldAllowManualReconcileRequest) {
    const shouldAllow = await dependencies.shouldAllowManualReconcileRequest({ connectorSessionId: parsedRequest.value.connectorSessionId })

    if (!shouldAllow) {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_completion_reconcile',
        result: 'rate_limited',
        targetConnectorSessionId: parsedRequest.value.connectorSessionId,
        errorCode: 'rate_limited',
      })

      return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('rate_limited'), { status: 429 }) })
    }
  }

  return Object.freeze({ ok: true, value: parsedRequest.value })
}

export async function executeAdminManualCompletionReconcile(
  requestBody: ManualCompletionReconcileRequest,
  dependencies: ManualCompletionReconcileExecutorDependencies,
): Promise<NextResponse> {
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

export function createAdminManualCompletionReconcileHandler(dependencies: ManualCompletionReconcileHandlerDependencies) {
  return async function handleAdminManualCompletionReconcile(request: NextRequest): Promise<NextResponse> {
    const preflight = await preflightAdminManualCompletionReconcileRequest(request, dependencies)

    if (!preflight.ok) {
      return preflight.response
    }

    return await executeAdminManualCompletionReconcile(preflight.value, dependencies)
  }
}

async function parseRequestBody(
  request: NextRequest,
): Promise<Readonly<{ ok: true; value: ManualCompletionReconcileRequest }> | Readonly<{ ok: false }>> {
  return await parseAdminManualJsonRequestBody(request, requestBodySchema)
}

function mapServiceError(error: unknown): Readonly<{ status: number; error: ManualCompletionReconcileErrorCode }> {
  return mapAdminManualCompletionReconcileServiceError(error)
}

function createSuccessResponse(data: ManualCompletionReconcileSuccessData): ManualCompletionReconcileSuccessResponse {
  return createAdminManualSuccessResponse(data)
}

function createFailureResponse(error: ManualCompletionReconcileErrorCode): ManualCompletionReconcileErrorResponse {
  return createAdminManualFailureResponse(error)
}

async function emitAuditEvent(
  dependencies: ManualCompletionReconcileAuditDependencies,
  event: ManualCompletionReconcileAuditEvent,
): Promise<void> {
  await emitAdminManualAuditEvent(dependencies, event)
}
