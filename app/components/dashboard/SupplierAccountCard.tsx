'use client'

export interface SupplierAccount {
  id: string
  provider: string
  planTier: string | null
  accountLabel: string
  status: string
  healthState: string
  createdAt: string
}

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  openai: 'ChatGPT / Codex',
  anthropic: 'Claude',
  gemini: 'Gemini',
}

const PROVIDER_COLORS: Readonly<Record<string, string>> = {
  openai: 'var(--sage-500)',
  anthropic: 'var(--void-300)',
  gemini: 'var(--tide-500)',
}

const STATUS_PILL: Readonly<Record<string, string>> = {
  active: 'pill pill-success',
  connected: 'pill pill-info',
  health_checking: 'pill pill-moon',
  pending_connection: 'pill pill-moon',
  cooldown: 'pill pill-warn',
  error: 'pill pill-warn',
  disabled: 'pill pill-idle',
  revoked: 'pill pill-idle',
}

const HEALTH_LABELS: Readonly<Record<string, string>> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  unhealthy: 'Unhealthy',
  cooldown: 'In cooldown',
  unknown: 'Not checked yet',
}

interface SupplierAccountCardProps {
  account: SupplierAccount
}

export function SupplierAccountCard({ account }: SupplierAccountCardProps) {
  const dotColor = PROVIDER_COLORS[account.provider] ?? 'var(--fg-3)'
  const providerLabel = PROVIDER_LABELS[account.provider] ?? account.provider
  const statusClass = STATUS_PILL[account.status] ?? 'pill pill-idle'
  const healthLabel = HEALTH_LABELS[account.healthState] ?? account.healthState

  return (
    <div className="card card-tight" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div style={{ width: 28, height: 28, borderRadius: '999px', background: dotColor, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 14, color: 'var(--fg-1)', lineHeight: 1.1 }}>
            {providerLabel}
            {account.planTier ? <span style={{ color: 'var(--fg-3)', fontWeight: 500 }}> · {account.planTier}</span> : null}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {account.accountLabel}
          </div>
        </div>
        <span className={statusClass}>
          <span className="pill-dot" />
          {account.status.replace(/_/g, ' ')}
        </span>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--fg-2)' }}>
        <span>
          <span style={{ color: 'var(--fg-3)' }}>health </span>
          <span style={{ color: 'var(--fg-1)' }}>{healthLabel}</span>
        </span>
        <span style={{ color: 'var(--fg-3)' }}>
          connected {new Date(account.createdAt).toLocaleDateString()}
        </span>
      </div>
    </div>
  )
}
