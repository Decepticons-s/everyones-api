'use client'

import { useEffect, useRef, useState } from 'react'

import { AddAccountDrawer } from '../components/dashboard/AddAccountDrawer'
import { AccountCard } from '../components/dashboard/AccountCard'
import { BuyerWalletPanel, type BuyerTransaction } from '../components/dashboard/BuyerWalletPanel'
import { SupplierAccountCard, type SupplierAccount } from '../components/dashboard/SupplierAccountCard'
import { ApiConsole } from '../components/dashboard/ApiConsole'
import { Icon } from '../components/dashboard/Icon'
import { LogsTable } from '../components/dashboard/LogsTable'
import { Sidebar } from '../components/dashboard/Sidebar'
import { StatCard } from '../components/dashboard/StatCard'
import { TopBar } from '../components/dashboard/TopBar'
import './dashboard.css'

type Mode = 'seller' | 'buyer'
type NavRoute = 'overview' | 'accounts' | 'sessions' | 'earnings' | 'browse' | 'console' | 'wallet' | 'settings'

interface Toast {
  kind: 'success' | 'error'
  text: string
}

interface BuyerWallet {
  balanceUsdCents: number
  selectedTier: string
}

interface BuyerPool {
  tier: string
  label: string
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  availableAccountCount: number
  status: 'active' | 'idle'
}

interface BuyerSession {
  id: string
  status: 'complete' | 'running' | 'failed' | 'aborted'
  account: string
  tokens: number
  costUsdCents: number
  durationSeconds: number
}

interface BuyerTransactionsData {
  transactions: readonly BuyerTransaction[]
  spentLast7dUsdCents: number
}

interface SupplierEarnings {
  payableBalanceUsdCents: number
  earnedLast7dUsdCents: number
  platformFeeLast7dUsdCents: number
  hostedSessionsLast7d: number
  activeAccountCount: number
}

interface SupplierSession {
  id: string
  status: 'complete' | 'running' | 'failed' | 'aborted'
  buyer: string
  tokens: number
  earnedUsdCents: number
  durationSeconds: number
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  if (minutes === 0) {
    return `${remainingSeconds}s`
  }
  return `${minutes}m ${remainingSeconds.toString().padStart(2, '0')}s`
}

function isBuyerWalletResponse(value: unknown): value is Readonly<{ success: true; data: BuyerWallet }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { balanceUsdCents?: unknown; selectedTier?: unknown }
  return Number.isSafeInteger(data.balanceUsdCents) && typeof data.selectedTier === 'string'
}

function isBuyerPool(value: unknown): value is BuyerPool {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const pool = value as Partial<BuyerPool>
  return typeof pool.tier === 'string'
    && typeof pool.label === 'string'
    && Number.isSafeInteger(pool.inputUsdCentsPer1k)
    && Number.isSafeInteger(pool.outputUsdCentsPer1k)
    && Number.isSafeInteger(pool.availableAccountCount)
    && (pool.status === 'active' || pool.status === 'idle')
}

function isBuyerPoolsResponse(value: unknown): value is Readonly<{ success: true; data: readonly BuyerPool[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isBuyerPool)
}

function isBuyerSession(value: unknown): value is BuyerSession {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const session = value as Partial<BuyerSession>
  return typeof session.id === 'string'
    && (session.status === 'complete' || session.status === 'running' || session.status === 'failed' || session.status === 'aborted')
    && typeof session.account === 'string'
    && Number.isSafeInteger(session.tokens)
    && Number.isSafeInteger(session.costUsdCents)
    && Number.isSafeInteger(session.durationSeconds)
}

function isBuyerSessionsResponse(value: unknown): value is Readonly<{ success: true; data: readonly BuyerSession[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isBuyerSession)
}

function isBuyerTransaction(value: unknown): value is BuyerTransaction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const transaction = value as Partial<BuyerTransaction>
  return typeof transaction.id === 'string'
    && Number.isSafeInteger(transaction.amountUsdCents)
    && Number.isSafeInteger(transaction.balanceAfterUsdCents)
    && (transaction.reason === 'admin_topup' || transaction.reason === 'request_charge' || transaction.reason === 'supplier_payout')
    && (typeof transaction.gatewayRequestId === 'string' || transaction.gatewayRequestId === null)
    && typeof transaction.createdAt === 'string'
}

function isBuyerTransactionsResponse(value: unknown): value is Readonly<{ success: true; data: BuyerTransactionsData }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { transactions?: unknown; spentLast7dUsdCents?: unknown }
  return Array.isArray(data.transactions)
    && data.transactions.every(isBuyerTransaction)
    && Number.isSafeInteger(data.spentLast7dUsdCents)
}

function isSupplierEarnings(value: unknown): value is SupplierEarnings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const earnings = value as Partial<SupplierEarnings>
  return Number.isSafeInteger(earnings.payableBalanceUsdCents)
    && Number.isSafeInteger(earnings.earnedLast7dUsdCents)
    && Number.isSafeInteger(earnings.platformFeeLast7dUsdCents)
    && Number.isSafeInteger(earnings.hostedSessionsLast7d)
    && Number.isSafeInteger(earnings.activeAccountCount)
}

function isSupplierEarningsResponse(value: unknown): value is Readonly<{ success: true; data: SupplierEarnings }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && isSupplierEarnings(body.data)
}

function isSupplierSession(value: unknown): value is SupplierSession {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const session = value as Partial<SupplierSession>
  return typeof session.id === 'string'
    && (session.status === 'complete' || session.status === 'running' || session.status === 'failed' || session.status === 'aborted')
    && typeof session.buyer === 'string'
    && Number.isSafeInteger(session.tokens)
    && Number.isSafeInteger(session.earnedUsdCents)
    && Number.isSafeInteger(session.durationSeconds)
}

function isSupplierSessionsResponse(value: unknown): value is Readonly<{ success: true; data: readonly SupplierSession[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isSupplierSession)
}


export default function DashboardPage() {
  const [mode, setMode]             = useState<Mode>('seller')
  const [route, setRoute]           = useState<NavRoute>('overview')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [toast, setToast]           = useState<Toast | null>(null)
  const [supplierAccounts, setSupplierAccounts] = useState<SupplierAccount[]>([])
  const [supplierAccountsLoaded, setSupplierAccountsLoaded] = useState(false)
  const [buyerWallet, setBuyerWallet] = useState<BuyerWallet | null>(null)
  const [buyerWalletLoaded, setBuyerWalletLoaded] = useState(false)
  const [buyerWalletError, setBuyerWalletError] = useState<string | null>(null)
  const [buyerPools, setBuyerPools] = useState<BuyerPool[]>([])
  const [buyerPoolsLoaded, setBuyerPoolsLoaded] = useState(false)
  const [buyerPoolsError, setBuyerPoolsError] = useState<string | null>(null)
  const [selectingBuyerPoolTier, setSelectingBuyerPoolTier] = useState<string | null>(null)
  const selectingBuyerPoolTierRef = useRef<string | null>(null)
  const [buyerSessions, setBuyerSessions] = useState<BuyerSession[]>([])
  const [buyerSessionsLoaded, setBuyerSessionsLoaded] = useState(false)
  const [buyerSessionsError, setBuyerSessionsError] = useState<string | null>(null)
  const [buyerTransactions, setBuyerTransactions] = useState<BuyerTransaction[]>([])
  const [buyerSpentLast7dUsdCents, setBuyerSpentLast7dUsdCents] = useState(0)
  const [buyerTransactionsLoaded, setBuyerTransactionsLoaded] = useState(false)
  const [buyerTransactionsError, setBuyerTransactionsError] = useState<string | null>(null)
  const [supplierEarnings, setSupplierEarnings] = useState<SupplierEarnings | null>(null)
  const [supplierEarningsLoaded, setSupplierEarningsLoaded] = useState(false)
  const [supplierEarningsError, setSupplierEarningsError] = useState<string | null>(null)
  const [supplierSessions, setSupplierSessions] = useState<SupplierSession[]>([])
  const [supplierSessionsLoaded, setSupplierSessionsLoaded] = useState(false)
  const [supplierSessionsError, setSupplierSessionsError] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(timer)
  }, [toast])

  async function loadSupplierAccounts() {
    try {
      const response = await fetch('/api/suppliers/accounts')
      if (!response.ok) {
        setSupplierAccountsLoaded(true)
        return
      }
      const data = (await response.json()) as { accounts?: SupplierAccount[] }
      setSupplierAccounts(data.accounts ?? [])
    } catch {
      // Leave the list empty; the connect drawer surfaces actionable errors.
    } finally {
      setSupplierAccountsLoaded(true)
    }
  }

  async function loadSupplierEarnings() {
    setSupplierEarningsLoaded(false)
    setSupplierEarningsError(null)

    try {
      const response = await fetch('/api/suppliers/earnings', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isSupplierEarningsResponse(data)) {
        setSupplierEarnings(null)
        setSupplierEarningsError('Seller earnings data is temporarily unavailable.')
        return
      }

      setSupplierEarningsError(null)
      setSupplierEarnings(Object.freeze({
        payableBalanceUsdCents: data.data.payableBalanceUsdCents,
        earnedLast7dUsdCents: data.data.earnedLast7dUsdCents,
        platformFeeLast7dUsdCents: data.data.platformFeeLast7dUsdCents,
        hostedSessionsLast7d: data.data.hostedSessionsLast7d,
        activeAccountCount: data.data.activeAccountCount,
      }))
    } catch {
      setSupplierEarnings(null)
      setSupplierEarningsError('Seller earnings data is temporarily unavailable.')
    } finally {
      setSupplierEarningsLoaded(true)
    }
  }

  async function loadSupplierSessions() {
    setSupplierSessionsLoaded(false)
    setSupplierSessionsError(null)

    try {
      const response = await fetch('/api/suppliers/sessions', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isSupplierSessionsResponse(data)) {
        setSupplierSessions([])
        setSupplierSessionsError('Could not load recent hosted sessions.')
        return
      }

      setSupplierSessionsError(null)
      setSupplierSessions([...data.data])
    } catch {
      setSupplierSessions([])
      setSupplierSessionsError('Could not load recent hosted sessions.')
    } finally {
      setSupplierSessionsLoaded(true)
    }
  }

  async function loadBuyerWallet() {
    await Promise.resolve()
    setBuyerWalletLoaded(false)
    setBuyerWalletError(null)

    try {
      const response = await fetch('/api/buyer/wallet', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isBuyerWalletResponse(data)) {
        setBuyerWallet(null)
        setBuyerWalletError('Could not load wallet balance.')
        return
      }

      setBuyerWalletError(null)
      setBuyerWallet(Object.freeze({
        balanceUsdCents: data.data.balanceUsdCents,
        selectedTier: data.data.selectedTier,
      }))
    } catch {
      setBuyerWallet(null)
      setBuyerWalletError('Could not load wallet balance.')
    } finally {
      setBuyerWalletLoaded(true)
    }
  }

  async function loadBuyerPools() {
    await Promise.resolve()
    setBuyerPoolsLoaded(false)
    setBuyerPoolsError(null)

    try {
      const response = await fetch('/api/buyer/pools', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isBuyerPoolsResponse(data)) {
        setBuyerPools([])
        setBuyerPoolsError('Could not load available pools.')
        return
      }

      setBuyerPoolsError(null)
      setBuyerPools([...data.data])
    } catch {
      setBuyerPools([])
      setBuyerPoolsError('Could not load available pools.')
    } finally {
      setBuyerPoolsLoaded(true)
    }
  }

  async function loadBuyerSessions() {
    await Promise.resolve()
    setBuyerSessionsLoaded(false)
    setBuyerSessionsError(null)

    try {
      const response = await fetch('/api/buyer/sessions', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isBuyerSessionsResponse(data)) {
        setBuyerSessions([])
        setBuyerSessionsError('Could not load recent sessions.')
        return
      }

      setBuyerSessionsError(null)
      setBuyerSessions([...data.data])
    } catch {
      setBuyerSessions([])
      setBuyerSessionsError('Could not load recent sessions.')
    } finally {
      setBuyerSessionsLoaded(true)
    }
  }

  async function loadBuyerTransactions() {
    await Promise.resolve()
    setBuyerTransactionsLoaded(false)
    setBuyerTransactionsError(null)

    try {
      const response = await fetch('/api/buyer/transactions', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
      })
      const data: unknown = await response.json().catch(() => null)

      if (!response.ok || !isBuyerTransactionsResponse(data)) {
        setBuyerTransactions([])
        setBuyerSpentLast7dUsdCents(0)
        setBuyerTransactionsError('Could not load wallet activity.')
        return
      }

      setBuyerTransactionsError(null)
      setBuyerTransactions([...data.data.transactions])
      setBuyerSpentLast7dUsdCents(data.data.spentLast7dUsdCents)
    } catch {
      setBuyerTransactions([])
      setBuyerSpentLast7dUsdCents(0)
      setBuyerTransactionsError('Could not load wallet activity.')
    } finally {
      setBuyerTransactionsLoaded(true)
    }
  }

  useEffect(() => {
    if (mode === 'seller') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadSupplierAccounts()
      void loadSupplierEarnings()
      void loadSupplierSessions()
    }
  }, [mode])

  useEffect(() => {
    if (mode === 'buyer') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadBuyerWallet()
      void loadBuyerPools()
      void loadBuyerSessions()
      void loadBuyerTransactions()
    }
  }, [mode])

  const isSeller   = mode === 'seller'
  const isConsole  = route === 'console'
  const isSettings = route === 'settings'
  const isWallet   = route === 'wallet'
  const buyerLogSessions = buyerSessions.map((session) => Object.freeze({
    id: session.id,
    status: session.status,
    buyer: '—',
    account: session.account,
    tokens: session.tokens,
    amountLabel: formatUsdCents(session.costUsdCents),
    duration: formatDuration(session.durationSeconds),
  }))
  const supplierLogSessions = supplierSessions.map((session) => Object.freeze({
    id: session.id,
    status: session.status,
    buyer: session.buyer,
    account: '—',
    tokens: session.tokens,
    amountLabel: formatUsdCents(session.earnedUsdCents),
    duration: formatDuration(session.durationSeconds),
  }))
  const sessions   = isSeller ? supplierLogSessions   : buyerLogSessions
  const buyerWalletBalance = buyerWallet ? formatUsdCents(buyerWallet.balanceUsdCents) : '—'
  const sellerBalance = supplierEarningsLoaded && supplierEarnings && !supplierEarningsError ? formatUsdCents(supplierEarnings.payableBalanceUsdCents) : '—'
  const sellerEarnedLast7d = supplierEarningsLoaded && supplierEarnings && !supplierEarningsError ? formatUsdCents(supplierEarnings.earnedLast7dUsdCents) : '—'
  const sellerPlatformFeeLast7d = supplierEarningsLoaded && supplierEarnings && !supplierEarningsError ? formatUsdCents(supplierEarnings.platformFeeLast7dUsdCents) : '—'
  const sellerHostedSessionsLast7d = supplierEarningsLoaded && supplierEarnings && !supplierEarningsError ? String(supplierEarnings.hostedSessionsLast7d) : '—'
  const sellerActiveAccountCount = supplierEarningsLoaded && supplierEarnings && !supplierEarningsError ? supplierEarnings.activeAccountCount : null
  const sellerActiveAccountLabel = sellerActiveAccountCount === 1 ? '1 account active.' : `${sellerActiveAccountCount ?? '—'} accounts active.`
  const openBuyerPools = buyerPools.filter((pool) => pool.status === 'active')
  const buyerAveragePoolPrice = openBuyerPools.length > 0
    ? formatUsdCents(Math.round(openBuyerPools.reduce((total, pool) => total + pool.outputUsdCentsPer1k, 0) / openBuyerPools.length))
    : '—'
  const buyerSpentLast7d = buyerTransactionsLoaded && !buyerTransactionsError
    ? formatUsdCents(buyerSpentLast7dUsdCents)
    : '—'
  const buyerStartedSessions = buyerSessionsLoaded && !buyerSessionsError ? String(buyerSessions.length) : '—'
  const buyerAveragePrice = buyerPoolsLoaded && !buyerPoolsError ? buyerAveragePoolPrice : '—'
  const topbarTitle = isConsole ? 'API console' : isSettings ? 'Settings' : isWallet ? 'Wallet' : isSeller ? 'Selling' : 'Browse'
  const dashboardEyebrow = isSeller ? 'Seller overview' : 'Find tokens · pay-as-you-go'
  const dashboardHeading = isSeller ? 'Seller workspace' : 'What are you launching today?'

  function handleModeChange(next: Mode) {
    setMode(next)
    setRoute('overview')
  }

  async function handleAccountAction(type: 'reauth' | 'launch', account: { id: string; provider?: string }) {
    if (type === 'reauth') {
      setToast({ kind: 'success', text: `Re-authorization started for ${account.id}.` })
      return
    }

    if (selectingBuyerPoolTierRef.current !== null) {
      return
    }

    selectingBuyerPoolTierRef.current = account.id
    setSelectingBuyerPoolTier(account.id)

    try {
      const response = await fetch('/api/buyer/pool', {
        method: 'POST',
        headers: Object.freeze({
          Accept: 'application/json',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(Object.freeze({ tier: account.id })),
      })

      if (!response.ok) {
        const failureBody: unknown = await response.json().catch(() => null)
        const failureError = typeof failureBody === 'object' && failureBody !== null && 'error' in failureBody
          ? failureBody.error
          : null
        setToast({
          kind: 'error',
          text: failureError === 'buyer_api_key_required'
            ? 'Create an API key in Console before starting a session.'
            : 'Could not select that pool.',
        })
        return
      }

      setToast({ kind: 'success', text: `Selected ${account.provider ?? `${account.id} pool`}.` })
      await Promise.all([loadBuyerWallet(), loadBuyerPools()])
    } catch {
      setToast({ kind: 'error', text: 'Could not select that pool.' })
    } finally {
      selectingBuyerPoolTierRef.current = null
      setSelectingBuyerPoolTier(null)
    }
  }

  return (
    <div className="app-shell">
      <Sidebar active={route} mode={mode} onNavigate={setRoute} onModeChange={handleModeChange} />

      <div className="app-main">
        <TopBar
          title={topbarTitle}
          balance={isSeller ? sellerBalance : buyerWalletBalance}
          mode={mode}
        />

        <div className="app-content">
          {isConsole ? <ApiConsole /> : isSettings ? (
            <section className="card" aria-labelledby="account-settings-heading" style={{ maxWidth: 760 }}>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Account</div>
              <h1 id="account-settings-heading" style={{ margin: '0 0 8px', fontFamily: 'var(--font-display)', fontSize: 32, color: 'var(--fg-1)' }}>
                Account settings
              </h1>
              <p style={{ margin: 0, color: 'var(--fg-2)', fontSize: 14 }}>
                Profile and account preferences will be managed here. API keys live in API Console.
              </p>
            </section>
          ) : isWallet ? (
            <div style={{ maxWidth: 760 }}>
              <BuyerWalletPanel
                walletLoaded={buyerWalletLoaded}
                walletBalance={buyerWalletBalance}
                walletError={buyerWalletError}
                selectedTier={buyerWallet?.selectedTier ?? null}
                transactions={buyerTransactions}
                transactionsLoaded={buyerTransactionsLoaded}
                transactionsError={buyerTransactionsError}
              />
            </div>
          ) : (
          <>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 24, gap: 24 }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                {dashboardEyebrow}
              </div>
              <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 36, letterSpacing: '-0.02em', margin: 0, color: 'var(--fg-1)' }}>
                {dashboardHeading}
              </h1>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: 15, color: 'var(--fg-2)', marginTop: 6 }}>
                {isSeller ? (
                  supplierEarningsError ? (
                    <>Seller earnings data is temporarily unavailable.</>
                  ) : (
                    <>{sellerActiveAccountLabel} <span style={{ color: 'var(--money-positive)', fontWeight: 500 }}>{sellerEarnedLast7d}</span> earned this week.</>
                  )
                ) : buyerPoolsError ? (
                  <>Available pool data is temporarily unavailable.</>
                ) : (
                  <>{buyerPoolsLoaded ? openBuyerPools.length : '—'} pools open right now. Average output price <span style={{ fontFamily: 'var(--font-mono)' }}>{buyerAveragePoolPrice} / 1k</span>.</>
                )}
              </div>
            </div>

            {isSeller ? (
              <button className="btn btn-primary" onClick={() => setDrawerOpen(true)}>
                <Icon name="plus" size={14} /> Connect an account
              </button>
            ) : (
              <button className="btn btn-primary" onClick={() => setRoute('console')}>
                <Icon name="zap" size={14} /> Quick start
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 28 }}>
            {isSeller ? (
              <>
                <StatCard eyebrow="Balance"            value={sellerBalance} accent="sage" delta={supplierEarningsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Earned · 7d"        value={sellerEarnedLast7d} accent="sage" delta={supplierEarningsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Sessions hosted"    value={sellerHostedSessionsLast7d} delta={supplierEarningsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Platform fee · 7d"  value={sellerPlatformFeeLast7d} delta={supplierEarningsError ? 'unavailable' : ''} />
              </>
            ) : (
              <>
                <StatCard eyebrow="Wallet"             value={buyerWalletBalance}   accent="moon" delta={buyerWalletError ? 'unavailable' : ''} />
                <StatCard eyebrow="Spent · 7d"         value={buyerSpentLast7d}                  delta={buyerTransactionsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Sessions started"   value={buyerStartedSessions} suffix="recent" delta={buyerSessionsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Avg. price · 1k"    value={buyerAveragePrice}                 delta={buyerPoolsError ? 'unavailable' : ''} />
              </>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 24 }}>
            <div>
              <div className="section-head">
                <h2>{isSeller ? 'Your accounts' : 'Available accounts'}</h2>
              </div>
              {isSeller ? (
                supplierAccounts.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    {supplierAccounts.map((account) => (
                      <SupplierAccountCard key={account.id} account={account} />
                    ))}
                  </div>
                ) : (
                  <div className="card" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--fg-2)' }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--fg-1)', marginBottom: 6 }}>
                      {supplierAccountsLoaded ? 'No accounts connected yet' : 'Loading your accounts…'}
                    </div>
                    {supplierAccountsLoaded && (
                      <div style={{ fontSize: 13 }}>
                        Connect a provider account to start renting out your quota.
                      </div>
                    )}
                  </div>
                )
              ) : buyerPoolsError ? (
                <div className="card" role="alert" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--ember-500)' }}>
                  Could not load available pools.
                </div>
              ) : buyerPools.length > 0 ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  {buyerPools.map((pool) => (
                    <AccountCard
                      key={pool.tier}
                      account={Object.freeze({
                        id: pool.tier,
                        provider: pool.label,
                        status: pool.status,
                        inputUsdCentsPer1k: pool.inputUsdCentsPer1k,
                        outputUsdCentsPer1k: pool.outputUsdCentsPer1k,
                        availableAccountCount: pool.availableAccountCount,
                      })}
                      mode={mode}
                      onAction={handleAccountAction}
                      isActionPending={selectingBuyerPoolTier === pool.tier}
                    />
                  ))}
                </div>
              ) : (
                <div className="card" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--fg-2)' }}>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--fg-1)', marginBottom: 6 }}>
                    {buyerPoolsLoaded ? 'No pools available yet' : 'Loading available pools…'}
                  </div>
                  {buyerPoolsLoaded && (
                    <div style={{ fontSize: 13 }}>
                      Healthy supplier accounts will appear here as soon as they are ready.
                    </div>
                  )}
                </div>
              )}

              <div className="section-head" style={{ marginTop: 32 }}>
                <h2>Recent sessions</h2>
              </div>
              {isSeller && supplierSessionsError ? (
                <div className="card" role="alert" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--ember-500)' }}>
                  Could not load recent hosted sessions.
                </div>
              ) : !isSeller && buyerSessionsError ? (
                <div className="card" role="alert" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--ember-500)' }}>
                  Could not load recent sessions.
                </div>
              ) : isSeller && sessions.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--fg-2)' }}>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--fg-1)', marginBottom: 6 }}>
                    {supplierSessionsLoaded ? 'No recent hosted sessions yet' : 'Loading recent hosted sessions…'}
                  </div>
                  {supplierSessionsLoaded && (
                    <div style={{ fontSize: 13 }}>
                      Completed buyer requests will appear here after your first hosted session.
                    </div>
                  )}
                </div>
              ) : !isSeller && sessions.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: '32px 24px', color: 'var(--fg-2)' }}>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--fg-1)', marginBottom: 6 }}>
                    {buyerSessionsLoaded ? 'No recent sessions yet' : 'Loading recent sessions…'}
                  </div>
                  {buyerSessionsLoaded && (
                    <div style={{ fontSize: 13 }}>
                      Completed buyer requests will appear here after your first session.
                    </div>
                  )}
                </div>
              ) : (
                <LogsTable sessions={sessions} mode={mode} />
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {!isSeller && (
                <BuyerWalletPanel
                  walletLoaded={buyerWalletLoaded}
                  walletBalance={buyerWalletBalance}
                  walletError={buyerWalletError}
                  selectedTier={buyerWallet?.selectedTier ?? null}
                  transactions={buyerTransactions}
                  transactionsLoaded={buyerTransactionsLoaded}
                  transactionsError={buyerTransactionsError}
                />
              )}
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      <AddAccountDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onConnect={(account) => {
          setToast({ kind: 'success', text: `Account connected. ${account.accountLabel} is live.` })
          void loadSupplierAccounts()
        }}
      />

      {toast && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          display: 'flex', alignItems: 'center', gap: 12,
          background: 'var(--surface-base)', border: '1px solid var(--border-soft)',
          borderRadius: 12, padding: '12px 18px',
          boxShadow: '0 1px 2px rgba(14,20,48,0.06), 0 12px 32px rgba(14,20,48,0.12)',
          zIndex: 100,
        }}>
          <div style={{ width: 20, height: 20, borderRadius: '999px', background: 'var(--sage-500)', color: 'var(--cream-50)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={12} />
          </div>
          <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--fg-1)' }}>{toast.text}</span>
        </div>
      )}
    </div>
  )
}
