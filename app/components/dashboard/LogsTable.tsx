'use client'

import { Icon } from './Icon'

type Mode = 'seller' | 'buyer'

interface Session {
  id: string
  status: 'complete' | 'running' | 'failed' | 'aborted'
  buyer: string
  account: string
  tokens: number
  amountLabel: string
  duration: string
}

interface LogsTableProps {
  sessions: readonly Session[]
  mode: Mode
}

const TH_STYLE: React.CSSProperties = {
  textAlign: 'left',
  fontFamily: 'var(--font-mono)',
  fontSize: 11,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: 'var(--fg-3)',
  padding: '10px 16px',
  borderBottom: '1px solid var(--border-soft)',
}

const TD_STYLE: React.CSSProperties = {
  padding: '12px 16px',
  fontSize: 14,
  color: 'var(--fg-1)',
}

const STATUS_CLASS: Record<Session['status'], string> = Object.freeze({
  complete: 'pill pill-success',
  running: 'pill pill-info',
  failed: 'pill pill-warn',
  aborted: 'pill pill-idle',
})

export function LogsTable({ sessions, mode }: LogsTableProps) {
  const isSeller = mode === 'seller'

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-body)' }}>
        <thead>
          <tr style={{ background: 'var(--cream-100)' }}>
            <th style={TH_STYLE}>Log entry</th>
            <th style={TH_STYLE}>{isSeller ? 'Buyer' : 'Account'}</th>
            <th style={{ ...TH_STYLE, textAlign: 'right' }}>Tokens</th>
            <th style={{ ...TH_STYLE, textAlign: 'right' }}>{isSeller ? 'Earned' : 'Cost'}</th>
            <th style={{ ...TH_STYLE, textAlign: 'right' }}>Duration</th>
            <th style={{ ...TH_STYLE, textAlign: 'right', width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {sessions.map((session, i) => (
            <tr key={session.id} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-soft)' }}>
              <td style={TD_STYLE}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className={STATUS_CLASS[session.status]} style={{ padding: '3px 8px' }}>
                    <span className="pill-dot" />
                    {session.status}
                  </span>
                  <span className="tnum" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--fg-3)' }}>
                    {session.id}
                  </span>
                </div>
              </td>
              <td style={{ ...TD_STYLE, color: 'var(--fg-2)' }}>
                {isSeller ? session.buyer : session.account}
              </td>
              <td style={{ ...TD_STYLE, textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                {session.tokens.toLocaleString()}
              </td>
              <td style={{ ...TD_STYLE, textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: isSeller ? 'var(--money-positive)' : 'var(--fg-1)', fontWeight: 500 }}>
                {isSeller ? '+ ' : '− '}{session.amountLabel}
              </td>
              <td style={{ ...TD_STYLE, textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--fg-3)' }}>
                {session.duration}
              </td>
              <td style={{ ...TD_STYLE, textAlign: 'right' }}>
                <button className="btn btn-ghost" style={{ padding: 4 }}>
                  <Icon name="more-horizontal" size={16} color="var(--fg-3)" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
