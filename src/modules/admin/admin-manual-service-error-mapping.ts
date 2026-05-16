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
  const matchedMessage = findKnownErrorMessage(error, [
    'supplier_connector_session_not_found',
    'invalid_supplier_status_transition',
    'supplier_connector_operation_failed',
    'supplier_cleanup_operation_failed',
  ])

  if (matchedMessage === 'supplier_connector_session_not_found') {
    return createMappedServiceError(404, 'supplier_connector_session_not_found')
  }

  if (matchedMessage) {
    const sharedError = mapSharedAdminManualServiceError(matchedMessage)

    if (sharedError) {
      return sharedError
    }
  }

  return createMappedServiceError(502, 'supplier_connector_operation_failed')
}

export function mapAdminManualHealthRefreshServiceError(
  error: unknown,
): AdminManualMappedServiceError<AdminManualHealthRefreshServiceErrorCode> {
  const matchedMessage = findKnownErrorMessage(error, [
    'supplier_account_not_found',
    'invalid_supplier_status_transition',
    'supplier_connector_operation_failed',
    'supplier_cleanup_operation_failed',
  ])

  if (matchedMessage === 'supplier_account_not_found') {
    return createMappedServiceError(404, 'supplier_account_not_found')
  }

  if (matchedMessage) {
    const sharedError = mapSharedAdminManualServiceError(matchedMessage)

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

  if (message === 'supplier_connector_operation_failed' || message === 'supplier_cleanup_operation_failed') {
    return createMappedServiceError(502, 'supplier_connector_operation_failed')
  }

  return null
}

function findKnownErrorMessage(error: unknown, knownMessages: readonly string[]): string | null {
  const queuedErrors = [error]
  const visitedErrors = new Set<Error>()
  let nextErrorIndex = 0

  while (nextErrorIndex < queuedErrors.length) {
    const currentError = queuedErrors[nextErrorIndex]
    nextErrorIndex += 1

    if (!(currentError instanceof Error)) {
      continue
    }

    if (visitedErrors.has(currentError)) {
      continue
    }

    visitedErrors.add(currentError)

    if (knownMessages.includes(currentError.message)) {
      return currentError.message
    }

    if (currentError instanceof AggregateError) {
      const nestedErrors = readAggregateErrorsSafely(currentError)
      queuedErrors.push(...nestedErrors)
    }

    queuedErrors.push(readCauseSafely(currentError))
  }

  return null
}

function readAggregateErrorsSafely(error: AggregateError): unknown[] {
  try {
    return Array.from(error.errors)
  } catch {
    return []
  }
}

function readCauseSafely(error: Error): unknown {
  try {
    return error.cause
  } catch {
    return undefined
  }
}

function createMappedServiceError<ErrorCode extends string>(
  status: number,
  error: ErrorCode,
): AdminManualMappedServiceError<ErrorCode> {
  return Object.freeze({ status, error })
}
