'use client'

import { Icon } from './Icon'

type SignalKind = 'success' | 'warn' | 'money' | 'info'

interface Signal {
  kind: SignalKind
  icon: string
  title: string
  body: string
  time: string
}

interface NotificationsPanelProps {
  signals: readonly Signal[]
}

const KIND_COLORS: Readonly<Record<SignalKind, { bg: string; fg: string }>> = {
  success: { bg: 'var(--sage-50)',      fg: 'var(--sage-500)' },
  warn:    { bg: 'var(--ember-50)',     fg: 'var(--ember-500)' },
  money:   { bg: 'var(--moonlight-50)', fg: 'var(--moonlight-700)' },
  info:    { bg: 'var(--tide-50)',      fg: 'var(--tide-500)' },
}

export function NotificationsPanel({ signals }: NotificationsPanelProps) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="eyebrow">Notifications</div>
        <a style={{ color: 'var(--tide-500)', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
          Mark all read
        </a>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {signals.map((signal, i) => {
          const colors = KIND_COLORS[signal.kind]
          return (
            <div key={i} style={{ display: 'flex', gap: 12, padding: '12px 0', borderTop: i === 0 ? 'none' : '1px solid var(--border-soft)' }}>
              <div style={{ width: 28, height: 28, borderRadius: '999px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: colors.bg, color: colors.fg }}>
                <Icon name={signal.icon} size={14} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-body)', fontSize: 13, fontWeight: 600, color: 'var(--fg-1)', lineHeight: 1.3 }}>
                  {signal.title}
                </div>
                <div style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--fg-2)', lineHeight: 1.4, marginTop: 2 }}>
                  {signal.body}
                </div>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', flexShrink: 0 }}>
                {signal.time}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
