import Link from 'next/link'
import type { CSSProperties } from 'react'

import './home.css'

interface Role {
  id: string
  href: string
  label: string
  tagline: string
  description: string
  icon: string
  char: string
  accent: string
}

const STATS = [
  { value: '3', label: 'Role Workspaces' },
  { value: '∞', label: 'Quota Capacity' },
  { value: '1', label: 'Control Plane' },
]

const ROLES: Role[] = [
  {
    id: 'buyer',
    href: '/buyer',
    label: 'Buyer',
    tagline: 'Consume at scale',
    description:
      'Access AI API quota across providers. Set budgets, monitor usage, and route requests intelligently through one unified interface.',
    icon: '◈',
    char: 'B',
    accent: '#3a7abf',
  },
  {
    id: 'supplier',
    href: '/supplier',
    label: 'Supplier',
    tagline: 'Monetize your capacity',
    description:
      'List surplus API quota on the marketplace. Set pricing, manage inventory, and reach thousands of buyers with zero infrastructure overhead.',
    icon: '◆',
    char: 'S',
    accent: '#c8a96e',
  },
  {
    id: 'admin',
    href: '/admin',
    label: 'Admin',
    tagline: 'Orchestrate the platform',
    description:
      'Full-spectrum control plane access. Monitor flows, manage accounts, and govern every transaction across the entire marketplace.',
    icon: '◉',
    char: 'A',
    accent: '#231f20',
  },
]

export default function HomePage() {
  return (
    <main className="home-main">
      <section className="home-hero">
        <span className="home-hero-watermark" aria-hidden>QUOTA</span>
        <div className="home-hero-inner">
          <p className="home-eyebrow">API Quota Marketplace</p>
          <h1 className="home-headline">
            Everyone&apos;s
            <br />
            <span className="home-headline-api">API</span>
          </h1>
          <p className="home-sub">
            The control plane for AI quota trading.
            <br />
            Buy capacity. Sell surplus. Govern everything.
          </p>
        </div>
      </section>

      <div className="home-stats" role="list" aria-label="Platform metrics">
        {STATS.map(({ value, label }) => (
          <div key={label} className="home-stat" role="listitem">
            <span className="home-stat-value">{value}</span>
            <span className="home-stat-label">{label}</span>
          </div>
        ))}
      </div>

      <section className="home-roles">
        <div className="home-roles-inner">
          <div className="home-roles-header">
            <h2 className="home-roles-title">Choose your workspace</h2>
            <span className="home-roles-count">3 Roles</span>
          </div>
          <nav className="home-roles-grid" aria-label="Role workspaces">
            {ROLES.map((role) => (
              <Link
                key={role.id}
                href={role.href}
                className="home-role-card"
                data-role-char={role.char}
                style={{ '--role-accent': role.accent } as CSSProperties}
              >
                <div className="home-role-mark" aria-hidden>
                  {role.icon}
                </div>
                <div className="home-role-body">
                  <p className="home-role-tagline">{role.tagline}</p>
                  <h3 className="home-role-name">{role.label}</h3>
                  <p className="home-role-desc">{role.description}</p>
                </div>
                <span className="home-role-cta" aria-hidden>
                  Enter workspace →
                </span>
              </Link>
            ))}
          </nav>
        </div>
      </section>

      <footer className="home-footer">
        <span className="home-footer-brand">Everyone&apos;s API</span>
        <span>Clean-room marketplace control plane</span>
      </footer>
    </main>
  )
}
