import { z } from 'zod'
import { NextResponse } from 'next/server'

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
} from '@/modules/admin/admin-manual-request-body'
import {
  adminManualSafeSupplierAccountSuccessDataSchema,
  type AdminManualSafeSupplierAccountSuccessData,
} from '@/modules/admin/admin-manual-safe-account-response'
import {
  mapAdminManualHealthRefreshServiceError,
  type AdminManualHealthRefreshServiceErrorCode,
} from '@/modules/admin/admin-manual-service-error-mapping'

const requestBodySchema = createAdminManualUuidRequestBodySchema('supplierAccountId')

type ManualHealthRefreshErrorCode =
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
