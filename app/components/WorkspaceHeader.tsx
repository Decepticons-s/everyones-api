'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { type CSSProperties, useState } from 'react'

interface WorkspaceHeaderProps {
  name: string
  caption: string
}

const ROLE_TABS = [
  { role: 'dashboard', href: '/dashboard', label: 'Dashboard', accent: 'var(--tide-500)' },
  { role: 'admin',     href: '/admin',     label: 'Admin',     accent: 'var(--void-300)' },
] as const

type Role = (typeof ROLE_TABS)[number]['role']

function currentRoleFromPath(pathname: string): Role {
  if (pathname.startsWith('/admin')) return 'admin'
  return 'dashboard'
}

async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' })
  window.location.href = '/'
}

export function WorkspaceHeader({ name, caption }: WorkspaceHeaderProps) {
  const pathname      = usePathname()
  const currentRole   = currentRoleFromPath(pathname)
  const currentAccent = ROLE_TABS.find((t) => t.role === currentRole)?.accent ?? 'var(--moonlight-500)'

  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const handleLogout = async () => {
    setIsLoggingOut(true)
    await logout()
  }

  return (
    <header className="ws-header">
      {/* Brand mark */}
      <Link
        href="/"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          textDecoration: 'none',
          flexShrink: 0,
          marginRight: 4,
        }}
      >
        <div
          style={{
            width: 24,
            height: 24,
            background: 'var(--void-300)',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--moonlight-300)',
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: 12,
            flexShrink: 0,
          }}
        >
          M
        </div>
      </Link>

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

      {/* Current page */}
      <span
        className="ws-role-tag"
        style={{ '--ws-accent': currentAccent } as CSSProperties}
      >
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
