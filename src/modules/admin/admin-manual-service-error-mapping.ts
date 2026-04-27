export type AdminManualCompletionReconcileServiceErrorCode =
  | 'supplier_connector_operation_failed'
  | 'supplier_connector_session_not_found'
  | 'invalid_supplier_status_transition'

export type AdminManualHealthRefreshServiceErrorCode =
  | 'supplier_account_not_found'
  | 'invalid_supplier_status_transition'
  | 'supplier_connector_operation_failed'

export type AdminManualMappedServiceError<ErrorCode extends string> = Readonly<{
  status: number
  error: ErrorCode
}>

export function mapAdminManualCompletionReconcileServiceError(
  error: unknown,
): AdminManualMappedServiceError<AdminManualCompletionReconcileServiceErrorCode> {
  if (error instanceof Error) {
    if (error.message === 'supplier_connector_session_not_found') {
      return createMappedServiceError(404, 'supplier_connector_session_not_found')
    }

    const sharedError = mapSharedAdminManualServiceError(error.message)

    if (sharedError) {
      return sharedError
    }
  }

  return createMappedServiceError(502, 'supplier_connector_operation_failed')
}

export function mapAdminManualHealthRefreshServiceError(
  error: unknown,
): AdminManualMappedServiceError<AdminManualHealthRefreshServiceErrorCode> {
  if (error instanceof Error) {
    if (error.message === 'supplier_account_not_found') {
      return createMappedServiceError(404, 'supplier_account_not_found')
    }

    const sharedError = mapSharedAdminManualServiceError(error.message)

    if (sharedError) {
      return sharedError
    }
  }

  return createMappedServiceError(502, 'supplier_connector_operation_failed')
}

function mapSharedAdminManualServiceError(
  message: string,
): AdminManualMappedServiceError<'invalid_supplier_status_transition' | 'supplier_connector_operation_failed'> | null {
  if (message === 'invalid_supplier_status_transition') {
    return createMappedServiceError(409, 'invalid_supplier_status_transition')
  }

  if (message === 'supplier_connector_operation_failed') {
    return createMappedServiceError(502, 'supplier_connector_operation_failed')
  }

  return null
}

function createMappedServiceError<ErrorCode extends string>(
  status: number,
  error: ErrorCode,
): AdminManualMappedServiceError<ErrorCode> {
  return Object.freeze({ status, error })
}
