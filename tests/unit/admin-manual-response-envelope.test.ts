import { describe, expect, test } from 'vitest'

import {
  createAdminManualFailureResponse,
  createAdminManualSuccessResponse,
} from '@/modules/admin/admin-manual-response-envelope'

describe('admin manual response envelope', () => {
  test('creates a frozen success response envelope', () => {
    const data = Object.freeze({ account: Object.freeze({ id: 'account-id' }) })

    const response = createAdminManualSuccessResponse(data)

    expect(response).toEqual({ success: true, data, error: null })
    expect(Object.isFrozen(response)).toBe(true)
  })

  test('creates a frozen failure response envelope', () => {
    const response = createAdminManualFailureResponse('invalid_request')

    expect(response).toEqual({ success: false, data: null, error: 'invalid_request' })
    expect(Object.isFrozen(response)).toBe(true)
  })
})
