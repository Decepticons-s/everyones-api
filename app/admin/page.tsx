import Link from 'next/link'
import type { CSSProperties } from 'react'

import StatusProbes from '../status-probes'
import '../workspace.css'

const FEATURES = [
  {
    icon: '🔗',
    title: 'Connectors',
    desc: 'Provider connection status, sync state, and last health refresh timestamp',
  },
  {
    icon: '⚙️',
    title: 'Recent Jobs',
    desc: 'Completion reconciliation runs, job outcomes, and operator-triggered actions',
  },
  {
    icon: '🧠',
    title: 'Model Readiness',
    desc: 'Available models per provider, readiness flags, and version tracking',
  },
  {
    icon: '📈',
    title: 'Usage Analytics',
    desc: 'Platform-wide request volume, token throughput, and quota burn rates',
  },
  {
    icon: '💼',
    title: 'Billing & Wallets',
    desc: 'Buyer balances, supplier payables, ledger entries, and top-up history',
  },
  {
    icon: '🔍',
    title: 'Audit Log',
    desc: 'Immutable log of account changes, role assignments, and operator actions',
  },
] as const

export default function AdminPage() {
  return (
    <main className="ws-main" style={{ '--ws-accent': '#231f20' } as CSSProperties}>
      <header className="ws-header">
        <Link href="/" className="ws-back">← Home</Link>
        <span className="ws-header-sep" aria-hidden="true" />
        <span className="ws-role-tag">Admin</span>
        <span className="ws-header-name">Control Plane</span>
        <span className="ws-header-caption">Platform governance</span>
      </header>

      <div className="ws-body">
        <StatusProbes />

        <div>
          <div className="ws-section-header">
            <h2 className="ws-section-title">Admin workspace</h2>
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
