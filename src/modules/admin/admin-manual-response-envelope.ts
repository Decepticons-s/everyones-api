export type AdminManualSuccessResponse<Data> = Readonly<{
  success: true
  data: Data
  error: null
}>

export type AdminManualFailureResponse<ErrorCode extends string> = Readonly<{
  success: false
  data: null
  error: ErrorCode
}>

export function createAdminManualSuccessResponse<Data>(data: Data): AdminManualSuccessResponse<Data> {
  return Object.freeze({
    success: true,
    data,
    error: null,
  })
}

export function createAdminManualFailureResponse<ErrorCode extends string>(
  error: ErrorCode,
): AdminManualFailureResponse<ErrorCode> {
  return Object.freeze({
    success: false,
    data: null,
    error,
  })
}
