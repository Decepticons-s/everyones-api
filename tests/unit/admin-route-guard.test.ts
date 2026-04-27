import { describe, expect, test } from 'vitest'

import { verifyAdminRouteAuthorization } from '@/modules/admin/admin-route-guard'

describe('admin route guard', () => {
  test('denies when configured admin trigger token is missing', () => {
    // Arrange
    const authorizationHeader = 'Bearer valid-token'

    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader,
      adminTriggerToken: undefined,
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
  })

  test('denies when configured admin trigger token is blank', () => {
    // Arrange
    const authorizationHeader = 'Bearer valid-token'

    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader,
      adminTriggerToken: '   ',
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
  })

  test('denies when Authorization header is missing', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: undefined,
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
  })

  test('denies non-Bearer authorization scheme', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: 'Basic abc123',
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
  })

  test('denies malformed Bearer authorization values', () => {
    const headers = ['Bearer', 'Bearer   ', 'Bearer expected-token extra-part']

    for (const authorizationHeader of headers) {
      const result = verifyAdminRouteAuthorization({
        authorizationHeader,
        adminTriggerToken: 'expected-token',
      })

      expect(result).toEqual({
        ok: false,
        response: {
          success: false,
          data: null,
          error: 'unauthorized',
        },
      })
    }
  })

  test('denies when bearer token does not match configured token', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: 'Bearer wrong-token',
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
  })

  test('returns success shape when bearer token matches configured token', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: 'Bearer expected-token',
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({ ok: true })
  })

  test('accepts configured token with surrounding whitespace after trim', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: 'Bearer expected-token',
      adminTriggerToken: '   expected-token   ',
    })

    // Assert
    expect(result).toEqual({ ok: true })
  })

  test('accepts Authorization header with mixed whitespace around scheme and token', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: '  Bearer\t expected-token  ',
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({ ok: true })
  })

  test('accepts case-insensitive Bearer scheme', () => {
    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: 'bEaReR expected-token',
      adminTriggerToken: 'expected-token',
    })

    // Assert
    expect(result).toEqual({ ok: true })
  })

  test('does not leak configured token or request authorization header in denied response', () => {
    // Arrange
    const header = 'Bearer raw-request-token'
    const adminTriggerToken = 'raw-configured-token'

    // Act
    const result = verifyAdminRouteAuthorization({
      authorizationHeader: header,
      adminTriggerToken,
    })

    // Assert
    expect(result).toEqual({
      ok: false,
      response: {
        success: false,
        data: null,
        error: 'unauthorized',
      },
    })
    const serialized = JSON.stringify(result)

    expect(serialized).not.toContain(header)
    expect(serialized).not.toContain(adminTriggerToken)
    expect(serialized).not.toContain('raw-request-token')
    expect(serialized).not.toContain('raw-configured-token')
  })
})
