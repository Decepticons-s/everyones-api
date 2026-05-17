'use client'

import { Icon, MarkLogo } from './Icon'

type Mode = 'seller' | 'buyer'
type NavRoute = 'overview' | 'accounts' | 'sessions' | 'earnings' | 'browse' | 'console' | 'wallet' | 'settings'

interface NavItem {
  id: NavRoute
  label: string
  icon: string
  badge?: string
}

const SELLER_NAV: readonly NavItem[] = [
  { id: 'overview',  label: 'Overview',     icon: 'layout-dashboard' },
  { id: 'accounts',  label: 'My accounts',  icon: 'rocket',          badge: '3' },
  { id: 'sessions',  label: 'Logs',         icon: 'activity',        badge: '12' },
  { id: 'earnings',  label: 'Earnings',     icon: 'circle-dollar' },
]

const BUYER_NAV: readonly NavItem[] = [
  { id: 'overview',  label: 'Overview',  icon: 'layout-dashboard' },
  { id: 'browse',    label: 'Browse',    icon: 'compass' },
  { id: 'console',   label: 'Console',   icon: 'terminal' },
  { id: 'sessions',  label: 'My logs',   icon: 'activity',  badge: '4' },
  { id: 'wallet',    label: 'Wallet',    icon: 'wallet' },
]

async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' })
  window.location.href = '/'
}

interface SidebarProps {
  active: NavRoute
  mode: Mode
  onNavigate: (route: NavRoute) => void
  onModeChange: (mode: Mode) => void
}

export function Sidebar({ active, mode, onNavigate, onModeChange }: SidebarProps) {
  const nav = mode === 'seller' ? SELLER_NAV : BUYER_NAV

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <MarkLogo size={28} color="var(--cream-50)" bgColor="var(--surface-base-dark)" />
        <span className="sidebar-brand-name">MoonDock</span>
      </div>

      <div style={{ padding: '0 6px 14px' }}>
        <div
          className="mode-switch"
          style={{ background: 'rgba(245,239,226,0.06)', border: '1px solid rgba(245,239,226,0.10)' }}
        >
          <button
            className="mode-switch-btn"
            onClick={() => onModeChange('seller')}
            style={{
              color: mode === 'seller' ? 'var(--void-300)' : 'rgba(245,239,226,0.65)',
              background: mode === 'seller' ? 'var(--moonlight-300)' : 'transparent',
            }}
          >
            Seller
          </button>
          <button
            className="mode-switch-btn"
            onClick={() => onModeChange('buyer')}
            style={{
              color: mode === 'buyer' ? 'var(--void-300)' : 'rgba(245,239,226,0.65)',
              background: mode === 'buyer' ? 'var(--moonlight-300)' : 'transparent',
            }}
          >
            Buyer
          </button>
        </div>
      </div>

      <div className="nav-section-label">{mode === 'seller' ? 'Selling' : 'Buying'}</div>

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
          {item.badge && <span className="nav-badge">{item.badge}</span>}
        </div>
      ))}

      <div className="nav-section-label">Account</div>
      <div
        className="nav-item"
        role="button"
        tabIndex={0}
        onClick={() => onNavigate('settings')}
        onKeyDown={(e) => e.key === 'Enter' && onNavigate('settings')}
      >
        <Icon name="settings" size={16} />
        <span>Settings</span>
      </div>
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

      <div style={{ marginTop: 'auto', padding: '14px 10px 0', borderTop: '1px solid rgba(245,239,226,0.08)' }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.06em', color: 'rgba(245,239,226,0.45)', textTransform: 'uppercase', marginBottom: 6 }}>
          v0.4 — beta
        </div>
        <div style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'rgba(245,239,226,0.55)', lineHeight: 1.4 }}>
          Trading hours: 24/7. Withdraws settle in 1–2 days.
        </div>
      </div>
    </aside>
  )
}
