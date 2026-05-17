'use client'

import { Icon } from './Icon'

type DeltaKind = 'up' | 'down'
type Accent = 'sage' | 'moon'

interface StatCardProps {
  eyebrow: string
  value: string
  prefix?: string
  suffix?: string
  delta?: string
  deltaKind?: DeltaKind
  sparkline?: readonly number[]
  accent?: Accent
}

export function StatCard({ eyebrow, value, prefix, suffix, delta, deltaKind, sparkline, accent }: StatCardProps) {
  const valueColor =
    accent === 'sage' ? 'var(--money-positive)' : 'var(--fg-1)'

  return (
    <div className="card">
      <div className="eyebrow" style={{ marginBottom: 10 }}>{eyebrow}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        {prefix && (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 20, color: 'var(--fg-2)' }}>{prefix}</span>
        )}
        <span className="tnum" style={{ fontFamily: 'var(--font-mono)', fontSize: 32, fontWeight: 500, letterSpacing: '-0.01em', color: valueColor, lineHeight: 1 }}>
          {value}
        </span>
        {suffix && (
          <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--fg-3)' }}>{suffix}</span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
        {delta != null && delta !== '' && (
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 500,
            color: deltaKind === 'down' ? 'var(--ember-500)' : 'var(--sage-500)',
          }}>
            <Icon name="trending-up" size={12} style={{ transform: deltaKind === 'down' ? 'scaleY(-1)' : 'none' }} />
            {delta}
          </span>
        )}
        {sparkline && sparkline.length > 0 && (
          <div className="spark-bar" style={{ flex: 1 }}>
            {sparkline.map((v, i) => (
              <div key={i} className="spark-bar-item" style={{ height: `${Math.max(4, v * 36)}px` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
