import { z } from 'zod'
import { NextResponse, type NextRequest } from 'next/server'

import {
  emitAdminManualAuditEvent,
  type AdminManualAuditDependencies,
  type AdminManualAuditEvent,
} from '@/modules/admin/admin-manual-audit-event'
import { createAdminManualPreflightHandler } from '@/modules/admin/admin-manual-preflight-handler'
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
  mapAdminManualHealthRefreshServiceError,
  type AdminManualHealthRefreshServiceErrorCode,
} from '@/modules/admin/admin-manual-service-error-mapping'
import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'

const requestBodySchema = createAdminManualUuidRequestBodySchema('supplierAccountId')

type ManualHealthRefreshErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'rate_limited'
  | AdminManualHealthRefreshServiceErrorCode

type ManualHealthRefreshSuccessData = AdminManualSafeSupplierAccountSuccessData

type ManualHealthRefreshSuccessResponse = AdminManualSuccessResponse<ManualHealthRefreshSuccessData>

type ManualHealthRefreshErrorResponse = AdminManualFailureResponse<ManualHealthRefreshErrorCode>

export type ManualHealthRefreshRequest = z.infer<typeof requestBodySchema>

type ManualHealthRefreshAuditEvent = AdminManualAuditEvent &
  Readonly<{
    action: 'admin_manual_health_refresh'
    errorCode?: ManualHealthRefreshErrorCode
  }>

type ManualHealthRefreshAuditDependencies = AdminManualAuditDependencies<ManualHealthRefreshAuditEvent>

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
    const targetSupplierAccountId = parsedRequest.value.supplierAccountId

    try {
      const shouldAllow = await dependencies.shouldAllowManualHealthRefreshRequest({ supplierAccountId: targetSupplierAccountId })

      if (!shouldAllow) {
        await emitAuditEvent(dependencies, {
          action: 'admin_manual_health_refresh',
          result: 'rate_limited',
          targetSupplierAccountId,
          errorCode: 'rate_limited',
        })

        return Object.freeze({ ok: false, response: NextResponse.json(createFailureResponse('rate_limited'), { status: 429 }) })
      }
    } catch {
      await emitAuditEvent(dependencies, {
        action: 'admin_manual_health_refresh',
        result: 'rate_limited',
        targetSupplierAccountId,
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

    const safeData = adminManualSafeSupplierAccountSuccessDataSchema.parse(result)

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
  return createAdminManualPreflightHandler(
    (request) => preflightAdminManualHealthRefreshRequest(request, dependencies),
    (requestBody) => executeAdminManualHealthRefresh(requestBody, dependencies),
  )
}

async function parseRequestBody(
  request: NextRequest,
): Promise<Readonly<{ ok: true; value: ManualHealthRefreshRequest }> | Readonly<{ ok: false }>> {
  return await parseAdminManualJsonRequestBody(request, requestBodySchema)
}

function mapServiceError(error: unknown): Readonly<{ status: number; error: ManualHealthRefreshErrorCode }> {
  return mapAdminManualHealthRefreshServiceError(error)
}

function createSuccessResponse(data: ManualHealthRefreshSuccessData): ManualHealthRefreshSuccessResponse {
  return createAdminManualSuccessResponse(data)
}

function createFailureResponse(error: ManualHealthRefreshErrorCode): ManualHealthRefreshErrorResponse {
  return createAdminManualFailureResponse(error)
}

async function emitAuditEvent(dependencies: ManualHealthRefreshAuditDependencies, event: ManualHealthRefreshAuditEvent): Promise<void> {
  await emitAdminManualAuditEvent(dependencies, event)
}
