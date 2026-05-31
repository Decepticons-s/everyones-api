'use client'

type Mode = 'seller' | 'buyer' | 'admin'

interface TopBarProps {
  title: string
  balance: string
  mode: Mode
}

export function TopBar({ title, balance, mode }: TopBarProps) {
  const accountLabel = mode === 'seller' ? 'Seller account' : mode === 'buyer' ? 'Buyer account' : 'Admin account'
  const accountInitial = mode === 'seller' ? 'S' : mode === 'buyer' ? 'B' : 'A'

  return (
    <header className="topbar">
      <div className="topbar-title">{title}</div>

      <div className="topbar-balance">
        <span className="topbar-balance-label">{mode === 'seller' ? 'Balance' : mode === 'buyer' ? 'Wallet' : 'Scope'}</span>
        <span className="topbar-balance-value">{balance}</span>
      </div>

      <div className="avatar" title={accountLabel}>{accountInitial}</div>
    </header>
  )
}
