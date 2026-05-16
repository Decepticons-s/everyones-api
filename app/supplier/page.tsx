import Link from 'next/link'
import type { CSSProperties } from 'react'

import StatusProbes from '../status-probes'
import '../workspace.css'

const FEATURES = [
  {
    icon: '🔌',
    title: 'Account Health',
    desc: 'Setup state, connection status, and model readiness across configured providers',
  },
  {
    icon: '📦',
    title: 'Quota Policy',
    desc: 'Inventory settings, rate limits, and allocation rules for listed quota',
  },
  {
    icon: '💰',
    title: 'Earnings',
    desc: 'Revenue from sold quota this period, pending settlement, and historical totals',
  },
  {
    icon: '🏦',
    title: 'Withdrawals',
    desc: 'Payable balance, withdrawal requests, and payout history',
  },
] as const

export default function SupplierPage() {
  return (
    <main className="ws-main" style={{ '--ws-accent': '#c8a96e' } as CSSProperties}>
      <header className="ws-header">
        <Link href="/" className="ws-back">← Home</Link>
        <span className="ws-header-sep" aria-hidden="true" />
        <span className="ws-role-tag">Supplier</span>
        <span className="ws-header-name">Operational Overview</span>
        <span className="ws-header-caption">Account · Quota · Earnings</span>
      </header>

      <div className="ws-body">
        <StatusProbes />

        <div>
          <div className="ws-section-header">
            <h2 className="ws-section-title">Supplier workspace</h2>
            <span className="ws-badge-soon">APIs pending</span>
          </div>
          <div className="ws-placeholder-grid">
            {FEATURES.map(({ icon, title, desc }) => (
              <div key={title} className="ws-placeholder-card">
                <span className="ws-placeholder-icon" aria-hidden="true">{icon}</span>
                <h3 className="ws-placeholder-title">{title}</h3>
                <p className="ws-placeholder-desc">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  )
}
