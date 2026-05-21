type BuyerTransactionReason = 'admin_topup' | 'request_charge' | 'supplier_payout'

export interface BuyerTransaction {
  id: string
  amountUsdCents: number
  balanceAfterUsdCents: number
  reason: BuyerTransactionReason
  gatewayRequestId: string | null
  createdAt: string
}

interface BuyerWalletPanelProps {
  walletLoaded: boolean
  walletBalance: string
  walletError: string | null
  selectedTier: string | null
  transactions: readonly BuyerTransaction[]
  transactionsLoaded: boolean
  transactionsError: string | null
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
}

function formatSignedUsdCents(cents: number): string {
  if (cents < 0) {
    return `− ${formatUsdCents(Math.abs(cents))}`
  }
  return `+ ${formatUsdCents(cents)}`
}

function formatTransactionReason(reason: BuyerTransactionReason): string {
  if (reason === 'admin_topup') {
    return 'Admin top-up'
  }

  if (reason === 'supplier_payout') {
    return 'Supplier payout'
  }

  return 'Request charge'
}

function formatTransactionDate(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) {
    return '—'
  }
  return date.toLocaleDateString('en-US', Object.freeze({ month: 'short', day: 'numeric' }))
}

export function BuyerWalletPanel({
  walletLoaded,
  walletBalance,
  walletError,
  selectedTier,
  transactions,
  transactionsLoaded,
  transactionsError,
}: BuyerWalletPanelProps) {
  return (
    <>
      <section className="card" aria-label="Buyer wallet">
        <div className="eyebrow" style={{ marginBottom: 8 }}>Buyer wallet</div>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 28, color: 'var(--fg-1)', marginBottom: 10 }}>
          {walletLoaded ? walletBalance : 'Loading…'}
        </div>
        {walletError ? (
          <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13 }}>{walletError}</div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fg-2)' }}>
            <span>Selected tier</span>
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-1)' }}>{selectedTier ?? '—'}</span>
          </div>
        )}
      </section>

      <section className="card" aria-label="Wallet transactions">
        <div className="eyebrow" style={{ marginBottom: 8 }}>Wallet activity</div>
        <h3 style={{ margin: '0 0 12px', fontFamily: 'var(--font-display)', fontSize: 18, color: 'var(--fg-1)' }}>
          Recent wallet activity
        </h3>
        {transactionsError ? (
          <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13 }}>Could not load wallet activity.</div>
        ) : transactions.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {transactions.map((transaction) => (
              <div key={transaction.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, paddingBottom: 10, borderBottom: '1px solid var(--border-soft)' }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fg-1)' }}>{formatTransactionReason(transaction.reason)}</div>
                  <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 2 }}>
                    {formatTransactionDate(transaction.createdAt)} · Balance {formatUsdCents(transaction.balanceAfterUsdCents)}
                  </div>
                </div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: transaction.amountUsdCents < 0 ? 'var(--ember-500)' : 'var(--money-positive)' }}>
                  {formatSignedUsdCents(transaction.amountUsdCents)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--fg-2)' }}>
            {transactionsLoaded ? 'No wallet activity yet' : 'Loading wallet activity…'}
          </div>
        )}
      </section>
    </>
  )
}
