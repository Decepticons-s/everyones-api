import { describe, expect, test } from 'vitest'

import { canAccessPath, parseRoles } from '@/modules/auth/roles'

describe('role parsing and public routes', () => {
  test('filters unknown roles and normalizes valid roles', () => {
    expect(parseRoles('supplier,unknown,buyer,buyer')).toEqual(['buyer', 'supplier'])
  })

  test('allows public routes without roles', () => {
    expect(canAccessPath('/login', [])).toBe(true)
    expect(canAccessPath('/api/health', [])).toBe(true)
  })
})
