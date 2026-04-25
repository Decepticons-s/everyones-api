export const ROLES = ['admin', 'buyer', 'supplier'] as const

export type Role = (typeof ROLES)[number]

const protectedRouteRoles: ReadonlyArray<Readonly<{ prefix: string; roles: readonly Role[] }>> = [
  { prefix: '/admin', roles: ['admin'] },
  { prefix: '/buyer', roles: ['admin', 'buyer'] },
  { prefix: '/supplier', roles: ['admin', 'supplier'] },
]

export function normalizeRoles(roles: readonly Role[]): Role[] {
  return [...new Set(roles)].sort()
}

export function hasRole(roles: readonly Role[], requiredRole: Role): boolean {
  return roles.includes(requiredRole)
}

export function canAccessPath(pathname: string, roles: readonly Role[]): boolean {
  const routePolicy = protectedRouteRoles.find((route) => pathname === route.prefix || pathname.startsWith(`${route.prefix}/`))

  if (!routePolicy) {
    return true
  }

  return routePolicy.roles.some((role) => hasRole(roles, role))
}

export function parseRoles(value: string | undefined): Role[] {
  if (!value) {
    return []
  }

  const parsedRoles = value
    .split(',')
    .map((role) => role.trim())
    .filter((role): role is Role => ROLES.includes(role as Role))

  return normalizeRoles(parsedRoles)
}
