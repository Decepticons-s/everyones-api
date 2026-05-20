'use client'

import { useEffect, useState } from 'react'

import { AddAccountDrawer } from '../components/dashboard/AddAccountDrawer'
import { AccountCard } from '../components/dashboard/AccountCard'
import { SupplierAccountCard, type SupplierAccount } from '../components/dashboard/SupplierAccountCard'
import { ApiConsole } from '../components/dashboard/ApiConsole'
import { Icon } from '../components/dashboard/Icon'
import { LogsTable } from '../components/dashboard/LogsTable'
import { NotificationsPanel } from '../components/dashboard/NotificationsPanel'
import { Sidebar } from '../components/dashboard/Sidebar'
import { StatCard } from '../components/dashboard/StatCard'
import { TopBar } from '../components/dashboard/TopBar'
import './dashboard.css'

// ─── Types ────────────────────────────────────────────────────────────────────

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

type BuyerTransactionReason = 'admin_topup' | 'request_charge' | 'supplier_payout'

interface BuyerTransaction {
  id: string
  amountUsdCents: number
  balanceAfterUsdCents: number
  reason: BuyerTransactionReason
  gatewayRequestId: string | null
  createdAt: string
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

// ─── Sample data ──────────────────────────────────────────────────────────────

const SELLER_SIGNALS = [
  { kind: 'success' as const, icon: 'check',          title: 'Account connected.',      body: 'gemini-adv-99e0 is live. Buyers can find it now.', time: '4m' },
  { kind: 'money'   as const, icon: 'circle-dollar',  title: 'Payout settled.',         body: '¥124.40 transferred to your wallet.',              time: '2h' },
  { kind: 'warn'    as const, icon: 'alert-triangle', title: 'gpt-plus-c2d4 paused.',   body: 'Token expired. Re-authorize from Settings.',        time: '6h' },
  { kind: 'info'    as const, icon: 'sparkles',       title: 'Surge pricing tonight.',  body: 'Demand for Claude Pro is up 38%. Auto-priced.',     time: '1d' },
]

const BUYER_SIGNALS = [
  { kind: 'success' as const, icon: 'check',     title: 'Session complete.',      body: '18,240 tokens used. Receipt mailed.',          time: '12m' },
  { kind: 'info'    as const, icon: 'sparkles',  title: 'New account available.', body: 'A Claude Pro account joined at ¥0.20 / 1k.',  time: '3h' },
]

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

// ─── Component ────────────────────────────────────────────────────────────────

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
  const signals    = isSeller ? SELLER_SIGNALS    : BUYER_SIGNALS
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
  const topbarTitle = isConsole ? 'API console' : isSeller ? 'Selling' : 'Browse'

  function handleModeChange(next: Mode) {
    setMode(next)
    setRoute('overview')
  }

  function handleAccountAction(type: 'reauth' | 'launch', account: { id: string }) {
    if (type === 'reauth') setToast({ kind: 'success', text: `Re-authorization started for ${account.id}.` })
    if (type === 'launch') setToast({ kind: 'success', text: `Session started on ${account.id}.` })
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
          {isConsole ? <ApiConsole /> : (
          <>
          {/* Page header */}
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 24, gap: 24 }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                {isSeller ? 'Wednesday · 28 May' : 'Find tokens · pay-as-you-go'}
              </div>
              <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 36, letterSpacing: '-0.02em', margin: 0, color: 'var(--fg-1)' }}>
                {isSeller ? 'Good evening, Wei.' : 'What are you launching today?'}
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
              <button className="btn btn-primary">
                <Icon name="zap" size={14} /> Quick start
              </button>
            )}
          </div>

          {/* Stats row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 28 }}>
            {isSeller ? (
              <>
                <StatCard eyebrow="Balance"            value={sellerBalance} accent="sage" delta={supplierEarningsError ? 'unavailable' : ''} sparkline={[0.3, 0.4, 0.5, 0.4, 0.6, 0.7, 0.65, 0.85, 0.9, 1, 0.95]} />
                <StatCard eyebrow="Earned · 7d"        value={sellerEarnedLast7d} accent="sage" delta={supplierEarningsError ? 'unavailable' : ''} sparkline={[0.2, 0.5, 0.3, 0.4, 0.6, 0.55, 0.8]} />
                <StatCard eyebrow="Sessions hosted"    value={sellerHostedSessionsLast7d} delta={supplierEarningsError ? 'unavailable' : ''} sparkline={[0.3, 0.4, 0.35, 0.5, 0.45, 0.6, 0.7]} />
                <StatCard eyebrow="Platform fee · 7d"  value={sellerPlatformFeeLast7d} delta={supplierEarningsError ? 'unavailable' : ''} />
              </>
            ) : (
              <>
                <StatCard eyebrow="Wallet"             value={buyerWalletBalance}   accent="moon" delta={buyerWalletError ? 'unavailable' : ''} />
                <StatCard eyebrow="Spent · 7d"         value={buyerSpentLast7d}                  delta={buyerTransactionsError ? 'unavailable' : ''} />
                <StatCard eyebrow="Sessions started"   value="14" suffix="this week"             delta="+ 4"     deltaKind="up" />
                <StatCard eyebrow="Avg. price · 1k"    prefix="¥" value="0.19"                  delta="− 5.2%"  deltaKind="down" />
              </>
            )}
          </div>

          {/* Main content grid */}
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 24 }}>
            {/* Left column */}
            <div>
              <div className="section-head">
                <h2>{isSeller ? 'Your accounts' : 'Available accounts'}</h2>
                <a className="section-link">View all <Icon name="arrow-right" size={12} /></a>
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
                <a className="section-link">Full history <Icon name="arrow-right" size={12} /></a>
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

            {/* Right column */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {!isSeller && (
                <section className="card" aria-label="Buyer wallet">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>Buyer wallet</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 28, color: 'var(--fg-1)', marginBottom: 10 }}>
                    {buyerWalletLoaded ? buyerWalletBalance : 'Loading…'}
                  </div>
                  {buyerWalletError ? (
                    <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13 }}>{buyerWalletError}</div>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fg-2)' }}>
                      <span>Selected tier</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-1)' }}>{buyerWallet?.selectedTier ?? '—'}</span>
                    </div>
                  )}
                </section>
              )}

              {!isSeller && (
                <section className="card" aria-label="Wallet transactions">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>Wallet activity</div>
                  <h3 style={{ margin: '0 0 12px', fontFamily: 'var(--font-display)', fontSize: 18, color: 'var(--fg-1)' }}>
                    Recent wallet activity
                  </h3>
                  {buyerTransactionsError ? (
                    <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13 }}>Could not load wallet activity.</div>
                  ) : buyerTransactions.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {buyerTransactions.map((transaction) => (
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
                      {buyerTransactionsLoaded ? 'No wallet activity yet' : 'Loading wallet activity…'}
                    </div>
                  )}
                </section>
              )}

              <NotificationsPanel signals={signals} />

              {/* Tip card */}
              <div className="card" style={{ background: 'var(--surface-base-dark)', color: 'var(--cream-50)', borderColor: 'transparent', position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', right: -40, top: -40, color: 'var(--moonlight-300)', opacity: 0.9 }}>
                  <svg width="140" height="140" viewBox="0 0 400 400" fill="none">
                    <circle cx="180" cy="200" r="160" fill="currentColor" />
                    <circle cx="250" cy="160" r="150" fill="var(--surface-base-dark)" />
                  </svg>
                </div>
                <div style={{ position: 'relative' }}>
                  <div className="eyebrow" style={{ color: 'rgba(245,239,226,0.55)', marginBottom: 10 }}>
                    {isSeller ? 'Tip' : 'Try this'}
                  </div>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 20, lineHeight: 1.2, marginBottom: 8 }}>
                    {isSeller ? 'Auto-pricing earns ~14% more.' : 'Pre-buy bundles save 12%.'}
                  </div>
                  <div style={{ fontSize: 13, color: 'rgba(245,239,226,0.72)', lineHeight: 1.5, marginBottom: 14 }}>
                    {isSeller
                      ? 'Let MoonDock adjust your prices to match demand. Set a floor and a ceiling — we do the rest.'
                      : 'Top up ¥100 once a month and pay 12% less per session. No expiration.'
                    }
                  </div>
                  <button className="btn btn-primary btn-sm">
                    {isSeller ? 'Enable auto-pricing' : 'Buy a bundle'} <Icon name="arrow-right" size={12} />
                  </button>
                </div>
              </div>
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

      {/* Toast */}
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
