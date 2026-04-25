import { describe, expect, test } from 'vitest'

import { canAccessPath, hasRole, normalizeRoles, type Role } from '@/modules/auth/roles'

describe('role checks', () => {
  test('normalizes duplicate roles without mutating the original list', () => {
    const roles: Role[] = ['buyer', 'buyer', 'admin']

    const normalizedRoles = normalizeRoles(roles)

    expect(normalizedRoles).toEqual(['admin', 'buyer'])
    expect(roles).toEqual(['buyer', 'buyer', 'admin'])
  })

  test('checks role membership', () => {
    expect(hasRole(['buyer', 'supplier'], 'supplier')).toBe(true)
    expect(hasRole(['buyer'], 'admin')).toBe(false)
  })

  test('denies protected shell routes by default', () => {
    expect(canAccessPath('/buyer', [])).toBe(false)
    expect(canAccessPath('/supplier', ['buyer'])).toBe(false)
    expect(canAccessPath('/admin', ['supplier'])).toBe(false)
  })

  test('allows role-aware shell routes', () => {
    expect(canAccessPath('/buyer', ['buyer'])).toBe(true)
    expect(canAccessPath('/supplier', ['supplier'])).toBe(true)
    expect(canAccessPath('/admin', ['admin'])).toBe(true)
    expect(canAccessPath('/buyer', ['admin'])).toBe(true)
    expect(canAccessPath('/supplier', ['admin'])).toBe(true)
  })
})
