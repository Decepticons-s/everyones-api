'use client'

import { Icon } from './Icon'

type Mode = 'seller' | 'buyer'
type AccountStatus = 'active' | 're-auth' | 'connecting' | 'live' | 'idle'

interface SellerAccount {
  id: string
  provider: string
  status: AccountStatus
  earnedWeek: number
  tokensUsed: number
  tokensCap: number
  utilization: number
}

interface BuyerAccount {
  id: string
  provider: string
  status: AccountStatus
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  availableAccountCount: number
}

type Account = SellerAccount | BuyerAccount

interface AccountCardProps {
  account: Account
  mode: Mode
  isActionPending?: boolean
  isSelected?: boolean
  onAction?: (type: 'reauth' | 'launch', account: Account) => void
}

const PROVIDER_COLORS: Readonly<Record<string, string>> = {
  'Claude Pro':     'var(--void-300)',
  'ChatGPT Plus':   'var(--sage-500)',
  'Gemini Adv.':    'var(--tide-500)',
  'Perplexity Pro': 'var(--ember-300)',
  'Mistral Pro':    'var(--moonlight-500)',
}

const STATUS_CLASS: Readonly<Record<AccountStatus, string>> = {
  active:      'pill pill-success',
  connecting:  'pill pill-moon',
  live:        'pill pill-info',
  're-auth':   'pill pill-warn',
  idle:        'pill pill-idle',
}

function isSellerAccount(account: Account, mode: Mode): account is SellerAccount {
  return mode === 'seller'
}

export function AccountCard({ account, mode, isActionPending = false, isSelected = false, onAction }: AccountCardProps) {
  const dotColor = PROVIDER_COLORS[account.provider] ?? 'var(--fg-3)'
  const statusClass = STATUS_CLASS[account.status] ?? 'pill pill-idle'
  const isSeller = isSellerAccount(account, mode)

  return (
    <div
      className="card card-tight"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0,
        borderColor: !isSeller && isSelected ? 'var(--money-positive)' : undefined,
        boxShadow: !isSeller && isSelected ? '0 0 0 1px var(--money-positive)' : undefined,
      }}
    >
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div style={{ width: 28, height: 28, borderRadius: '999px', background: dotColor, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 14, color: 'var(--fg-1)', lineHeight: 1.1 }}>
            {account.provider}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', lineHeight: 1.3 }}>
            {account.id}
          </div>
        </div>
        <span className={statusClass}>
          <span className="pill-dot" />
          {account.status}
        </span>
      </div>

      {isSeller ? (
        <SellerBody account={account as SellerAccount} onAction={(type) => onAction?.(type, account)} />
      ) : (
        <BuyerBody account={account as BuyerAccount} isActionPending={isActionPending} isSelected={isSelected} onAction={() => onAction?.('launch', account)} />
      )}
    </div>
  )
}

function SellerBody({ account, onAction }: { account: SellerAccount; onAction: (type: 'reauth') => void }) {
  const isReauth = account.status === 're-auth'
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <span className="tnum" style={{ fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 500, color: isReauth ? 'var(--fg-1)' : 'var(--money-positive)' }}>
          {isReauth ? '¥0.00' : `¥${account.earnedWeek.toFixed(2)}`}
        </span>
        <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: isReauth ? 'var(--ember-500)' : 'var(--fg-3)' }}>
          {isReauth ? 'paused — token expired' : 'earned this week'}
        </span>
      </div>

      {isReauth ? (
        <div style={{ marginTop: 14 }}>
          <button className="btn btn-dark btn-sm" style={{ width: '100%', justifyContent: 'center' }} onClick={() => onAction('reauth')}>
            Re-authorize
          </button>
        </div>
      ) : (
        <>
          <div style={{ marginTop: 12, height: 4, borderRadius: '999px', background: 'var(--cream-300)', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${account.utilization}%`, background: 'var(--moonlight-300)' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)' }}>
            <span>{account.tokensUsed.toLocaleString()} / {account.tokensCap.toLocaleString()}</span>
            <span>{account.utilization}%</span>
          </div>
        </>
      )}
    </>
  )
}

function BuyerBody({ account, isActionPending, isSelected, onAction }: { account: BuyerAccount; isActionPending: boolean; isSelected: boolean; onAction: () => void }) {
  const outputPrice = `$${(account.outputUsdCentsPer1k / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
  const inputPrice = `$${(account.inputUsdCentsPer1k / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
  const isLaunchable = account.availableAccountCount > 0
  const isLaunchDisabled = !isLaunchable || isActionPending
  const availability = isLaunchable
    ? `${account.availableAccountCount} ${account.availableAccountCount === 1 ? 'account' : 'accounts'} available`
    : 'No healthy accounts'

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
        <span className="tnum" style={{ fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 500, color: 'var(--fg-1)' }}>
          {outputPrice}
        </span>
        <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--fg-3)' }}>/ 1k output</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--fg-2)' }}>
        <span>{availability}</span>
        <span>
          <span style={{ color: 'var(--fg-3)' }}>input </span>
          <span className="tnum" style={{ color: 'var(--fg-1)', fontFamily: 'var(--font-mono)' }}>{inputPrice}</span>
        </span>
      </div>
      <div style={{ marginTop: 14 }}>
        <button className="btn btn-primary btn-sm" style={{ width: '100%', justifyContent: 'center' }} onClick={onAction} disabled={isLaunchDisabled}>
          <Icon name={isSelected ? 'shield-check' : 'zap'} size={13} /> {isActionPending ? 'Selecting…' : isSelected ? 'Selected pool' : isLaunchable ? 'Select pool' : 'Unavailable'}
        </button>
      </div>
    </>
  )
}
