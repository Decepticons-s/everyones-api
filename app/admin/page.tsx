'use client'

import type { CSSProperties, FormEvent } from 'react'
import { useEffect, useState } from 'react'

import { WorkspaceHeader } from '../components/WorkspaceHeader'
import { AdminBuyerUsagePanel } from './components/AdminBuyerUsagePanel'
import { AdminReadinessDetailsCard } from './components/AdminReadinessDetailsCard'
import StatusProbes from '../status-probes'
import '../workspace.css'

const MAX_TOP_UP_USD_CENTS = 10_000_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface TopUpSuccessResponse {
  success: true
  data: Readonly<{ balanceUsdCents: number }>
}

type AdminWalletType = 'buyer_cash' | 'supplier_payable' | 'platform_revenue'
type AdminWalletStatus = 'active' | 'frozen' | 'closed'

interface AdminWalletView {
  id: string
  userId: string
  userDisplayName: string
  walletType: AdminWalletType
  currency: 'USD'
  status: AdminWalletStatus
  balanceUsdCents: number
  updatedAt: string
}

interface AdminAuditLogView {
  id: string
  actorUserId: string | null
  actorDisplayName: string | null
  action: string
  targetType: string
  targetId: string | null
  createdAt: string
}

interface AdminOverviewSummary {
  activeSupplierAccounts: number
  healthySupplierAccounts: number
  degradedSupplierAccounts: number
  buyerWalletBalanceUsdCents: number
  supplierPayableBalanceUsdCents: number
  gatewayRequestsLast24h: number
  auditLogsLast24h: number
}

interface SupplierAccountView {
  id: string
  supplierUserId: string
  provider: string
  planTier: string | null
  accountLabel: string
  connectorType: string
  status: string
  healthState: string
  lastHealthCheckAt: string | null
  lastTokenRefreshAt: string | null
  cooldownUntil: string | null
  failureCountRecent: number
  latencyEwmaMs: number | null
  createdAt: string
  updatedAt: string
  disabledAt: string | null
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

function isTopUpSuccessResponse(value: unknown): value is TopUpSuccessResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { balanceUsdCents?: unknown }
  return Number.isSafeInteger(data.balanceUsdCents)
}

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isAdminOverviewSummary(value: unknown): value is AdminOverviewSummary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const summary = value as Partial<AdminOverviewSummary>
  return isNonNegativeSafeInteger(summary.activeSupplierAccounts)
    && isNonNegativeSafeInteger(summary.healthySupplierAccounts)
    && isNonNegativeSafeInteger(summary.degradedSupplierAccounts)
    && Number.isSafeInteger(summary.buyerWalletBalanceUsdCents)
    && Number.isSafeInteger(summary.supplierPayableBalanceUsdCents)
    && isNonNegativeSafeInteger(summary.gatewayRequestsLast24h)
    && isNonNegativeSafeInteger(summary.auditLogsLast24h)
}

function isAdminOverviewResponse(value: unknown): value is Readonly<{ success: true; data: AdminOverviewSummary }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && isAdminOverviewSummary(body.data)
}

function isAdminWalletType(value: unknown): value is AdminWalletType {
  return value === 'buyer_cash' || value === 'supplier_payable' || value === 'platform_revenue'
}

function isAdminWalletStatus(value: unknown): value is AdminWalletStatus {
  return value === 'active' || value === 'frozen' || value === 'closed'
}

function isAdminWalletView(value: unknown): value is AdminWalletView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const wallet = value as Partial<AdminWalletView>
  return typeof wallet.id === 'string'
    && typeof wallet.userId === 'string'
    && typeof wallet.userDisplayName === 'string'
    && isAdminWalletType(wallet.walletType)
    && wallet.currency === 'USD'
    && isAdminWalletStatus(wallet.status)
    && Number.isSafeInteger(wallet.balanceUsdCents)
    && typeof wallet.updatedAt === 'string'
}

function isAdminWalletsResponse(value: unknown): value is Readonly<{ success: true; data: readonly AdminWalletView[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isAdminWalletView)
}

function isAdminAuditLogView(value: unknown): value is AdminAuditLogView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const auditLog = value as Partial<AdminAuditLogView>
  return typeof auditLog.id === 'string'
    && isNullableString(auditLog.actorUserId)
    && isNullableString(auditLog.actorDisplayName)
    && typeof auditLog.action === 'string'
    && typeof auditLog.targetType === 'string'
    && isNullableString(auditLog.targetId)
    && typeof auditLog.createdAt === 'string'
}

function isAdminAuditLogsResponse(value: unknown): value is Readonly<{ success: true; data: readonly AdminAuditLogView[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isAdminAuditLogView)
}

function isSupplierAccountView(value: unknown): value is SupplierAccountView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const account = value as Partial<SupplierAccountView>
  return typeof account.id === 'string'
    && typeof account.supplierUserId === 'string'
    && typeof account.provider === 'string'
    && isNullableString(account.planTier)
    && typeof account.accountLabel === 'string'
    && typeof account.connectorType === 'string'
    && typeof account.status === 'string'
    && typeof account.healthState === 'string'
    && isNullableString(account.lastHealthCheckAt)
    && isNullableString(account.lastTokenRefreshAt)
    && isNullableString(account.cooldownUntil)
    && Number.isSafeInteger(account.failureCountRecent)
    && (Number.isSafeInteger(account.latencyEwmaMs) || account.latencyEwmaMs === null)
    && typeof account.createdAt === 'string'
    && typeof account.updatedAt === 'string'
    && isNullableString(account.disabledAt)
}

function isSupplierAccountsResponse(value: unknown): value is Readonly<{ success: true; data: readonly SupplierAccountView[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isSupplierAccountView)
}

function formatLatency(milliseconds: number | null): string {
  return milliseconds === null ? '—' : `${milliseconds}ms`
}

export default function AdminPage() {
  const [buyerUserId, setBuyerUserId] = useState('')
  const [amountUsdCents, setAmountUsdCents] = useState('')
  const [adminToken, setAdminToken] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [overview, setOverview] = useState<AdminOverviewSummary | null>(null)
  const [overviewLoaded, setOverviewLoaded] = useState(false)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [wallets, setWallets] = useState<readonly AdminWalletView[]>([])
  const [walletsLoaded, setWalletsLoaded] = useState(false)
  const [walletsError, setWalletsError] = useState<string | null>(null)
  const [auditLogs, setAuditLogs] = useState<readonly AdminAuditLogView[]>([])
  const [auditLogsLoaded, setAuditLogsLoaded] = useState(false)
  const [auditLogsError, setAuditLogsError] = useState<string | null>(null)
  const [supplierAccounts, setSupplierAccounts] = useState<readonly SupplierAccountView[]>([])
  const [supplierAccountsLoaded, setSupplierAccountsLoaded] = useState(false)
  const [supplierAccountsError, setSupplierAccountsError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/overview', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminOverviewResponse(body)) {
          return Object.freeze({ overview: null, error: 'Could not load platform overview.' })
        }

        return Object.freeze({ overview: body.data, error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ overview: null, error: 'Could not load platform overview.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setOverview(result.overview)
        setOverviewError(result.error)
        setOverviewLoaded(true)
      })

    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/wallets', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminWalletsResponse(body)) {
          return Object.freeze({ wallets: Object.freeze([]) as readonly AdminWalletView[], error: 'Could not load wallets.' })
        }

        return Object.freeze({ wallets: [...body.data] as readonly AdminWalletView[], error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ wallets: Object.freeze([]) as readonly AdminWalletView[], error: 'Could not load wallets.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setWallets(result.wallets)
        setWalletsError(result.error)
        setWalletsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/audit-logs', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminAuditLogsResponse(body)) {
          return Object.freeze({ auditLogs: Object.freeze([]) as readonly AdminAuditLogView[], error: 'Could not load audit logs.' })
        }

        return Object.freeze({ auditLogs: [...body.data] as readonly AdminAuditLogView[], error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ auditLogs: Object.freeze([]) as readonly AdminAuditLogView[], error: 'Could not load audit logs.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setAuditLogs(result.auditLogs)
        setAuditLogsError(result.error)
        setAuditLogsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/supplier-accounts', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isSupplierAccountsResponse(body)) {
          return Object.freeze({ accounts: Object.freeze([]) as readonly SupplierAccountView[], error: 'Could not load supplier accounts.' })
        }

        return Object.freeze({ accounts: [...body.data] as readonly SupplierAccountView[], error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ accounts: Object.freeze([]) as readonly SupplierAccountView[], error: 'Could not load supplier accounts.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setSupplierAccounts(result.accounts)
        setSupplierAccountsError(result.error)
        setSupplierAccountsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  async function submitTopUp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)
    setStatus(null)

    const formData = new FormData(event.currentTarget)
    const normalizedBuyerUserId = String(formData.get('buyerUserId') ?? '').trim()
    const parsedAmount = Number(String(formData.get('amountUsdCents') ?? ''))
    const normalizedAdminToken = String(formData.get('adminToken') ?? '').trim()

    if (!UUID_PATTERN.test(normalizedBuyerUserId)) {
      setError('Enter a valid buyer user ID.')
      return
    }

    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a positive whole-cent amount.')
      return
    }

    if (parsedAmount > MAX_TOP_UP_USD_CENTS) {
      setError('Amount must be at most 10,000,000 USD cents.')
      return
    }

    setIsSubmitting(true)

    try {
      const response = await fetch('/api/admin/wallets/topup', {
        method: 'POST',
        headers: Object.freeze({
          'Content-Type': 'application/json',
          ...(normalizedAdminToken ? { Authorization: `Bearer ${normalizedAdminToken}` } : {}),
        }),
        body: JSON.stringify({ buyerUserId: normalizedBuyerUserId, amountUsdCents: parsedAmount }),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isTopUpSuccessResponse(body)) {
        setError(response.status === 404 ? 'Buyer wallet was not found.' : 'Could not top up wallet.')
        return
      }

      setStatus(`Updated balance: ${formatUsdCents(body.data.balanceUsdCents)}`)
    } catch {
      setError('Could not top up wallet.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="ws-main" style={{ '--ws-accent': '#231f20' } as CSSProperties}>
      <WorkspaceHeader name="Control Plane" caption="Platform governance" />

      <div className="ws-body">
        <StatusProbes />

        <section className="ws-card" aria-label="Platform overview">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Platform overview</h2>
            <span className="ws-badge-soon">Live read</span>
          </div>

          {overviewError ? (
            <div className="ws-alert ws-alert-error" role="alert">Could not load platform overview.</div>
          ) : overview ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Active suppliers</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatCount(overview.activeSupplierAccounts)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Healthy suppliers</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatCount(overview.healthySupplierAccounts)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Degraded suppliers</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatCount(overview.degradedSupplierAccounts)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Buyer wallet balance</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatUsdCents(overview.buyerWalletBalanceUsdCents)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Supplier payable</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatUsdCents(overview.supplierPayableBalanceUsdCents)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Gateway requests · 24h</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatCount(overview.gatewayRequestsLast24h)}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Audit logs · 24h</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 24, fontWeight: 700 }}>{formatCount(overview.auditLogsLast24h)}</div>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
              {overviewLoaded ? 'No platform overview data found.' : 'Loading platform overview…'}
            </div>
          )}
        </section>

        <AdminReadinessDetailsCard />

        <section className="ws-card" aria-label="Supplier account visibility">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Supplier account visibility</h2>
            <span className="ws-badge-soon">Live read</span>
          </div>

          {supplierAccountsError ? (
            <div className="ws-alert ws-alert-error" role="alert">Could not load supplier accounts.</div>
          ) : supplierAccounts.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Account</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Provider</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Plan</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>State</th>
                    <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {supplierAccounts.map((account) => (
                    <tr key={account.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600 }}>{account.accountLabel}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{account.provider}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{account.planTier ?? '—'}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{account.status} / {account.healthState}</td>
                      <td style={{ padding: '12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{formatLatency(account.latencyEwmaMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
              {supplierAccountsLoaded ? 'No supplier accounts found.' : 'Loading supplier accounts…'}
            </div>
          )}
        </section>

        <section className="ws-card" aria-label="Billing & wallets">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Billing & wallets</h2>
            <span className="ws-badge-soon">Live read</span>
          </div>

          {walletsError ? (
            <div className="ws-alert ws-alert-error" role="alert">Could not load wallets.</div>
          ) : wallets.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Owner</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Wallet</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {wallets.map((wallet) => (
                    <tr key={wallet.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600 }}>{wallet.userDisplayName}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{wallet.walletType}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{wallet.status}</td>
                      <td style={{ padding: '12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{formatUsdCents(wallet.balanceUsdCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
              {walletsLoaded ? 'No wallets found.' : 'Loading wallets…'}
            </div>
          )}
        </section>

        <AdminBuyerUsagePanel />

        <section className="ws-card" aria-label="Audit log visibility">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Audit log visibility</h2>
            <span className="ws-badge-soon">Live read</span>
          </div>

          {auditLogsError ? (
            <div className="ws-alert ws-alert-error" role="alert">Could not load audit logs.</div>
          ) : auditLogs.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Actor</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Action</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Target</th>
                    <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((auditLog) => (
                    <tr key={auditLog.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600 }}>{auditLog.actorDisplayName ?? 'System'}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{auditLog.action}</td>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{auditLog.targetType}</td>
                      <td style={{ padding: '12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{auditLog.createdAt}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
              {auditLogsLoaded ? 'No audit logs found.' : 'Loading audit logs…'}
            </div>
          )}
        </section>

        <section className="ws-card" aria-label="Buyer wallet top-up">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Buyer wallet top-up</h2>
            <span className="ws-badge-soon">Live action</span>
          </div>

          <form onSubmit={submitTopUp}>
            <div className="ws-field">
              <label className="ws-label" htmlFor="buyer-user-id">Buyer user ID</label>
              <input
                id="buyer-user-id"
                name="buyerUserId"
                value={buyerUserId}
                onChange={(event) => setBuyerUserId(event.target.value)}
                placeholder="Paste buyer user ID"
              />
              <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 4 }}>
                UUID format from buyer wallet or admin panel
              </div>
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="amount-usd-cents">Amount, USD cents</label>
              <input
                id="amount-usd-cents"
                name="amountUsdCents"
                inputMode="numeric"
                value={amountUsdCents}
                onChange={(event) => setAmountUsdCents(event.target.value)}
                placeholder="Enter whole-cent amount"
              />
              <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 4 }}>
                100 cents = $1.00, max 10,000,000 cents ($100,000)
              </div>
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="admin-trigger-token">Admin trigger token</label>
              <input
                id="admin-trigger-token"
                name="adminToken"
                type="password"
                value={adminToken}
                onChange={(event) => setAdminToken(event.target.value)}
                placeholder="Required by the top-up API"
              />
            </div>

            {error && <div className="ws-alert ws-alert-error" role="alert">{error}</div>}
            {status && <div className="ws-alert ws-alert-success" role="status">{status}</div>}

            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Topping up…' : 'Top up wallet'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
