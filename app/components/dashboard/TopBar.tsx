'use client'

import { Icon } from './Icon'

type Mode = 'seller' | 'buyer'

interface TopBarProps {
  title: string
  balance: string
  mode: Mode
}

export function TopBar({ title, balance, mode }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-title">{title}</div>

      <div className="topbar-search">
        <Icon name="search" size={14} color="var(--fg-3)" />
        <input
          placeholder={mode === 'seller' ? 'Search accounts, sessions, IDs…' : 'Search connects by model or price…'}
          readOnly
        />
        <kbd>⌘K</kbd>
      </div>

      <button className="btn btn-ghost" style={{ padding: 8 }} aria-label="Notifications">
        <Icon name="bell" size={18} />
      </button>

      <div className="topbar-balance">
        <span className="topbar-balance-label">{mode === 'seller' ? 'Balance' : 'Wallet'}</span>
        <span className="topbar-balance-value">¥ {balance}</span>
      </div>

      <div className="avatar" title="Lin Wei">LW</div>
    </header>
  )
}
