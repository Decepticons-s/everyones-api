'use client'

import type { CSSProperties } from 'react'

import { Icon, MarkLogo } from './Icon'

type Mode = 'seller' | 'buyer' | 'admin'
type NavRoute = 'overview' | 'accounts' | 'sessions' | 'earnings' | 'browse' | 'console' | 'wallet'

interface NavItem {
  id: NavRoute
  label: string
  icon: string
}

const SELLER_NAV: readonly NavItem[] = [
  { id: 'overview',  label: 'Overview',     icon: 'layout-dashboard' },
  { id: 'accounts',  label: 'My accounts',  icon: 'rocket' },
  { id: 'sessions',  label: 'Logs',         icon: 'activity' },
  { id: 'earnings',  label: 'Earnings',     icon: 'circle-dollar' },
]

const BUYER_NAV: readonly NavItem[] = [
  { id: 'overview',  label: 'Overview',  icon: 'layout-dashboard' },
  { id: 'browse',    label: 'Browse',    icon: 'compass' },
  { id: 'console',   label: 'Console',   icon: 'terminal' },
  { id: 'sessions',  label: 'My logs',   icon: 'activity' },
  { id: 'wallet',    label: 'Wallet',    icon: 'wallet' },
]

const ADMIN_NAV: readonly NavItem[] = [
  { id: 'overview', label: 'Control plane', icon: 'layout-dashboard' },
]

const MODE_LABELS: Readonly<Record<Mode, string>> = Object.freeze({
  seller: 'Seller',
  buyer: 'Buyer',
  admin: 'Admin',
})

async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' })
  window.location.href = '/'
}

interface SidebarProps {
  active: NavRoute
  mode: Mode
  showSellerMode?: boolean
  showBuyerMode?: boolean
  hasAdminRole?: boolean
  onNavigate: (route: NavRoute) => void
  onModeChange: (mode: Mode) => void
}

export function Sidebar({
  active,
  mode,
  showSellerMode = true,
  showBuyerMode = true,
  hasAdminRole = false,
  onNavigate,
  onModeChange,
}: SidebarProps) {
  const nav = mode === 'seller' ? SELLER_NAV : mode === 'buyer' ? BUYER_NAV : ADMIN_NAV
  const visibleModes = [
    ...(showSellerMode ? ['seller'] as const : []),
    ...(showBuyerMode ? ['buyer'] as const : []),
    ...(hasAdminRole ? ['admin'] as const : []),
  ]

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <MarkLogo size={28} color="var(--cream-50)" bgColor="var(--surface-base-dark)" />
        <span className="sidebar-brand-name">MoonDock</span>
      </div>

      <div style={{ padding: '0 6px 14px' }}>
        <div
          className="mode-switch"
          data-mode-count={visibleModes.length}
          style={{
            gridTemplateColumns: `repeat(${visibleModes.length}, minmax(0, 1fr))`,
            background: 'rgba(245,239,226,0.06)',
            border: '1px solid rgba(245,239,226,0.10)',
          } as CSSProperties}
        >
          {visibleModes.map((visibleMode, index) => (
            <button
              key={visibleMode}
              className={`mode-switch-btn${mode === visibleMode ? ' active' : ''}`}
              onClick={() => onModeChange(visibleMode)}
              style={{
                gridColumn: index + 1,
                background: mode === visibleMode ? '#f5c66b' : 'transparent',
                color: mode === visibleMode ? '#11162f' : 'rgba(245,239,226,0.65)',
                borderRadius: 999,
              }}
            >
              {MODE_LABELS[visibleMode]}
            </button>
          ))}
        </div>
      </div>

      <div className="nav-section-label">{mode === 'seller' ? 'Selling' : mode === 'buyer' ? 'Buying' : 'Admin'}</div>

      {nav.map((item) => (
        <div
          key={item.id}
          className={`nav-item${active === item.id ? ' active' : ''}`}
          onClick={() => onNavigate(item.id)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onNavigate(item.id)}
        >
          <Icon name={item.icon} size={16} />
          <span>{item.label}</span>
        </div>
      ))}

      <div className="nav-section-label">Account</div>
      <div
        className="nav-item"
        role="button"
        tabIndex={0}
        onClick={() => void logout()}
        onKeyDown={(e) => e.key === 'Enter' && void logout()}
      >
        <Icon name="log-out" size={16} />
        <span>Log out</span>
      </div>
    </aside>
  )
}
