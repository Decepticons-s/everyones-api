'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { type CSSProperties, useState } from 'react'

interface WorkspaceHeaderProps {
  name: string
  caption: string
}

const ROLE_TABS = [
  { role: 'buyer',    href: '/buyer',    label: 'Buyer',    accent: '#3a7abf' },
  { role: 'supplier', href: '/supplier', label: 'Supplier', accent: '#c8a96e' },
  { role: 'admin',    href: '/admin',    label: 'Admin',    accent: '#231f20' },
] as const

type Role = (typeof ROLE_TABS)[number]['role']

function currentRoleFromPath(pathname: string): Role {
  if (pathname.startsWith('/admin'))    return 'admin'
  if (pathname.startsWith('/supplier')) return 'supplier'
  return 'buyer'
}

async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' })
  window.location.href = '/'
}

export function WorkspaceHeader({ name, caption }: WorkspaceHeaderProps) {
  const pathname = usePathname()
  const currentRole = currentRoleFromPath(pathname)
  const currentAccent = ROLE_TABS.find((t) => t.role === currentRole)?.accent ?? '#3a7abf'

  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const handleLogout = async () => {
    setIsLoggingOut(true)
    await logout()
  }

  return (
    <header className="ws-header">
      {/* Role tabs */}
      <nav className="ws-role-tabs" aria-label="Switch workspace">
        {ROLE_TABS.map((tab) => (
          <Link
            key={tab.role}
            href={tab.href}
            className={`ws-role-tab${currentRole === tab.role ? ' ws-role-tab-active' : ''}`}
            style={{ '--tab-accent': tab.accent } as CSSProperties}
            aria-current={currentRole === tab.role ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <span className="ws-header-sep" aria-hidden />

      {/* Current page info */}
      <span className="ws-role-tag" style={{ background: currentAccent }}>
        {currentRole}
      </span>
      <span className="ws-header-name">{name}</span>
      <span className="ws-header-caption">{caption}</span>

      {/* Logout */}
      <button
        className="ws-logout-btn"
        onClick={handleLogout}
        disabled={isLoggingOut}
        aria-label="Log out"
      >
        {isLoggingOut ? '…' : 'Log out'}
      </button>
    </header>
  )
}
