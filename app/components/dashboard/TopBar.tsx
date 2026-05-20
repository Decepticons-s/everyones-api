'use client'

type Mode = 'seller' | 'buyer'

interface TopBarProps {
  title: string
  balance: string
  mode: Mode
}

export function TopBar({ title, balance, mode }: TopBarProps) {
  const accountLabel = mode === 'seller' ? 'Seller account' : 'Buyer account'
  const accountInitial = mode === 'seller' ? 'S' : 'B'

  return (
    <header className="topbar">
      <div className="topbar-title">{title}</div>

      <div className="topbar-balance">
        <span className="topbar-balance-label">{mode === 'seller' ? 'Balance' : 'Wallet'}</span>
        <span className="topbar-balance-value">{balance}</span>
      </div>

      <div className="avatar" title={accountLabel}>{accountInitial}</div>
    </header>
  )
}
