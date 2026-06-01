'use client'

import type { CSSProperties, FormEvent } from 'react'
import { useEffect, useState } from 'react'

import { WorkspaceHeader } from '../WorkspaceHeader'
import { AdminBuyerUsagePanel } from '../../admin/components/AdminBuyerUsagePanel'
import { AdminReadinessDetailsCard } from '../../admin/components/AdminReadinessDetailsCard'
import StatusProbes from '../../status-probes'
import '../../workspace.css'

const MAX_TOP_UP_USD_CENTS = 10_000_000
const MAX_ROUTE_WEIGHT = 10_000
const DEFAULT_ROUTE_WEIGHT = 100
const PLAN_TIER_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/i

type AuthSessionRole = 'admin' | 'buyer' | 'supplier'
type AdminUserStatus = 'active' | 'disabled' | 'pending_review'
type AdminBuyerWalletStatus = 'active' | 'frozen' | 'closed'

interface TopUpSuccessResponse {
  success: true
  data: Readonly<{ balanceUsdCents: number }>
}

interface AuthMeSuccessResponse {
  roles: readonly AuthSessionRole[]
}

interface AdminControlPlaneProps {
  embedded?: boolean
  onBackToDashboard?: () => void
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

interface AdminUserView {
  id: string
  email: string | null
  displayName: string
  status: AdminUserStatus
  roles: readonly AuthSessionRole[]
  buyerWalletStatus: AdminBuyerWalletStatus | null
  buyerWalletBalanceUsdCents: number | null
  createdAt: string
  lastLoginAt: string | null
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
  routeWeight?: number
}

interface SupplierAccountDraft {
  accountLabel: string
  planTier: string
  routeWeight: string
}

interface SupplierAccountManagementSuccessResponse {
  success: true
  data: Readonly<{ account: SupplierAccountView }>
}

interface SupplierAccountDeleteSuccessResponse {
  success: true
  data: Readonly<{ supplierAccountId: string }>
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

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isAuthSessionRole(value: unknown): value is AuthSessionRole {
  return value === 'admin' || value === 'buyer' || value === 'supplier'
}

function isAuthMeSuccessResponse(value: unknown): value is AuthMeSuccessResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { roles?: unknown }
  return Array.isArray(body.roles) && body.roles.every(isAuthSessionRole)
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

function isAdminUserStatus(value: unknown): value is AdminUserStatus {
  return value === 'active' || value === 'disabled' || value === 'pending_review'
}

function isAdminBuyerWalletStatus(value: unknown): value is AdminBuyerWalletStatus {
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

function isAdminUserView(value: unknown): value is AdminUserView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const user = value as Partial<AdminUserView>
  return typeof user.id === 'string'
    && isNullableString(user.email)
    && typeof user.displayName === 'string'
    && isAdminUserStatus(user.status)
    && Array.isArray(user.roles)
    && user.roles.every(isAuthSessionRole)
    && (isAdminBuyerWalletStatus(user.buyerWalletStatus) || user.buyerWalletStatus === null)
    && (Number.isSafeInteger(user.buyerWalletBalanceUsdCents) || user.buyerWalletBalanceUsdCents === null)
    && typeof user.createdAt === 'string'
    && isNullableString(user.lastLoginAt)
}

function isAdminUsersResponse(value: unknown): value is Readonly<{ success: true; data: readonly AdminUserView[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isAdminUserView)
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
    && (account.routeWeight === undefined || isPositiveSafeInteger(account.routeWeight))
}

function isSupplierAccountsResponse(value: unknown): value is Readonly<{ success: true; data: readonly SupplierAccountView[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isSupplierAccountView)
}

function isSupplierAccountManagementSuccessResponse(value: unknown): value is SupplierAccountManagementSuccessResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { account?: unknown }
  return isSupplierAccountView(data.account)
}

function isSupplierAccountDeleteSuccessResponse(value: unknown): value is SupplierAccountDeleteSuccessResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { supplierAccountId?: unknown }
  return typeof data.supplierAccountId === 'string'
}

function formatLatency(milliseconds: number | null): string {
  return milliseconds === null ? '—' : `${milliseconds}ms`
}

function getSupplierAccountRouteWeight(account: SupplierAccountView): number {
  return isPositiveSafeInteger(account.routeWeight) ? account.routeWeight : DEFAULT_ROUTE_WEIGHT
}

function createSupplierAccountDraft(account: SupplierAccountView): SupplierAccountDraft {
  return Object.freeze({
    accountLabel: account.accountLabel,
    planTier: account.planTier ?? '',
    routeWeight: String(getSupplierAccountRouteWeight(account)),
  })
}

function createSupplierAccountDrafts(accounts: readonly SupplierAccountView[]): Readonly<Record<string, SupplierAccountDraft>> {
  return Object.freeze(Object.fromEntries(accounts.map((account) => [account.id, createSupplierAccountDraft(account)])))
}

function formatSupplierAccountManagementError(statusCode: number): string {
  if (statusCode === 401) return 'Admin session is not valid.'
  if (statusCode === 403) return 'Admin role is required.'
  if (statusCode === 400) return 'Check the account fields and try again.'
  if (statusCode === 404) return 'Supplier account was not found.'
  if (statusCode === 409) return 'That account cannot be changed from its current state.'
  if (statusCode === 429) return 'Too many account management requests. Try again shortly.'
  return 'Could not update supplier account.'
}

function isRechargeableBuyerUser(user: AdminUserView): boolean {
  return user.status === 'active' && user.roles.includes('buyer') && user.buyerWalletStatus === 'active' && user.buyerWalletBalanceUsdCents !== null
}

export default function AdminControlPlane({ embedded = false, onBackToDashboard }: AdminControlPlaneProps = {}) {
  const [selectedBuyerUserId, setSelectedBuyerUserId] = useState('')
  const [amountUsdCents, setAmountUsdCents] = useState('')
  const [adminSessionError, setAdminSessionError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [overview, setOverview] = useState<AdminOverviewSummary | null>(null)
  const [overviewLoaded, setOverviewLoaded] = useState(false)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [wallets, setWallets] = useState<readonly AdminWalletView[]>([])
  const [walletsLoaded, setWalletsLoaded] = useState(false)
  const [walletsError, setWalletsError] = useState<string | null>(null)
  const [adminUsers, setAdminUsers] = useState<readonly AdminUserView[]>([])
  const [adminUsersLoaded, setAdminUsersLoaded] = useState(false)
  const [adminUsersError, setAdminUsersError] = useState<string | null>(null)
  const [auditLogs, setAuditLogs] = useState<readonly AdminAuditLogView[]>([])
  const [auditLogsLoaded, setAuditLogsLoaded] = useState(false)
  const [auditLogsError, setAuditLogsError] = useState<string | null>(null)
  const [supplierAccounts, setSupplierAccounts] = useState<readonly SupplierAccountView[]>([])
  const [supplierAccountsLoaded, setSupplierAccountsLoaded] = useState(false)
  const [supplierAccountsError, setSupplierAccountsError] = useState<string | null>(null)
  const [supplierAccountDrafts, setSupplierAccountDrafts] = useState<Readonly<Record<string, SupplierAccountDraft>>>(Object.freeze({}))
  const [supplierAccountActionId, setSupplierAccountActionId] = useState<string | null>(null)
  const [supplierAccountActionError, setSupplierAccountActionError] = useState<string | null>(null)
  const [supplierAccountActionStatus, setSupplierAccountActionStatus] = useState<string | null>(null)

  useEffect(() => {
    let isMounted = true

    async function checkAdminSession(): Promise<void> {
      try {
        const response = await fetch('/api/auth/me', {
          headers: Object.freeze({ Accept: 'application/json' }),
          cache: 'no-store',
        })
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAuthMeSuccessResponse(body) || !body.roles.includes('admin')) {
          if (!isMounted) return

          setAdminSessionError('Admin session changed in another tab. Sign in as admin again before using this page.')
          setSelectedBuyerUserId('')
          setAmountUsdCents('')
          setSupplierAccountActionError(null)
          setSupplierAccountActionStatus(null)
          setError(null)
          setStatus(null)
          return
        }

        if (isMounted) {
          setAdminSessionError(null)
        }
      } catch {
        if (isMounted) {
          setAdminSessionError('Could not verify the current admin session.')
        }
      }
    }

    void checkAdminSession()

    const handleWindowFocus = (): void => {
      void checkAdminSession()
    }

    const handlePageShow = (): void => {
      void checkAdminSession()
    }

    window.addEventListener('focus', handleWindowFocus)
    window.addEventListener('pageshow', handlePageShow)

    return () => {
      isMounted = false
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('pageshow', handlePageShow)
    }
  }, [])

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

    void fetch('/api/admin/users', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminUsersResponse(body)) {
          return Object.freeze({ users: Object.freeze([]) as readonly AdminUserView[], error: 'Could not load registered users.' })
        }

        return Object.freeze({ users: [...body.data] as readonly AdminUserView[], error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ users: Object.freeze([]) as readonly AdminUserView[], error: 'Could not load registered users.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setAdminUsers(result.users)
        setAdminUsersError(result.error)
        setAdminUsersLoaded(true)
        setSelectedBuyerUserId((currentSelectedBuyerUserId) => (
          result.users.some((user) => user.id === currentSelectedBuyerUserId && isRechargeableBuyerUser(user))
            ? currentSelectedBuyerUserId
            : ''
        ))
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
        setSupplierAccountDrafts(createSupplierAccountDrafts(result.accounts))
        setSupplierAccountsError(result.error)
        setSupplierAccountsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  async function submitTopUp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)
    setStatus(null)

    if (adminSessionError) {
      setError('Sign in as admin again before using this page.')
      return
    }

    const formData = new FormData(event.currentTarget)
    const parsedAmount = Number(String(formData.get('amountUsdCents') ?? ''))
    const selectedBuyer = adminUsers.find((user) => user.id === selectedBuyerUserId && isRechargeableBuyerUser(user))

    if (!selectedBuyer) {
      setError('Select a buyer with an active cash wallet.')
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
        }),
        body: JSON.stringify({ buyerUserId: selectedBuyer.id, amountUsdCents: parsedAmount }),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isTopUpSuccessResponse(body)) {
        setError(response.status === 404 ? 'Buyer wallet was not found.' : 'Could not top up wallet.')
        return
      }

      setAdminUsers((currentUsers) => Object.freeze(currentUsers.map((user) => (
        user.id === selectedBuyer.id
          ? Object.freeze({ ...user, buyerWalletBalanceUsdCents: body.data.balanceUsdCents })
          : user
      ))))
      setWallets((currentWallets) => Object.freeze(currentWallets.map((wallet) => (
        wallet.userId === selectedBuyer.id && wallet.walletType === 'buyer_cash'
          ? Object.freeze({ ...wallet, balanceUsdCents: body.data.balanceUsdCents })
          : wallet
      ))))
      setStatus(`Updated balance: ${formatUsdCents(body.data.balanceUsdCents)}`)
    } catch {
      setError('Could not top up wallet.')
    } finally {
      setIsSubmitting(false)
    }
  }

  function updateSupplierAccountDraft(accountId: string, patch: Partial<SupplierAccountDraft>): void {
    setSupplierAccountDrafts((currentDrafts) => {
      const previousDraft = currentDrafts[accountId]

      if (!previousDraft) {
        return currentDrafts
      }

      return Object.freeze({
        ...currentDrafts,
        [accountId]: Object.freeze({
          ...previousDraft,
          ...patch,
        }),
      })
    })
  }

  function upsertSupplierAccount(updatedAccount: SupplierAccountView): void {
    setSupplierAccounts((currentAccounts) => {
      const existingAccount = currentAccounts.find((account) => account.id === updatedAccount.id)
      const mergedAccount = Object.freeze({
        ...existingAccount,
        ...updatedAccount,
        routeWeight: updatedAccount.routeWeight ?? existingAccount?.routeWeight ?? DEFAULT_ROUTE_WEIGHT,
      })

      if (!existingAccount) {
        return Object.freeze([mergedAccount, ...currentAccounts])
      }

      return Object.freeze(currentAccounts.map((account) => (account.id === updatedAccount.id ? mergedAccount : account)))
    })

    setSupplierAccountDrafts((currentDrafts) => Object.freeze({
      ...currentDrafts,
      [updatedAccount.id]: createSupplierAccountDraft({
        ...updatedAccount,
        routeWeight: updatedAccount.routeWeight ?? (
          Number.isInteger(Number(currentDrafts[updatedAccount.id]?.routeWeight))
            ? Number(currentDrafts[updatedAccount.id]?.routeWeight)
            : DEFAULT_ROUTE_WEIGHT
        ),
      }),
    }))
  }

  async function requestSupplierAccountMutation(
    actionId: string,
    request: Readonly<{ path: string; method: 'PATCH' | 'POST'; body: Readonly<Record<string, unknown>>; successMessage: string }>,
  ): Promise<void> {
    setSupplierAccountActionError(null)
    setSupplierAccountActionStatus(null)

    if (adminSessionError) {
      setSupplierAccountActionError('Sign in as admin again before managing supplier accounts.')
      return
    }

    setSupplierAccountActionId(actionId)

    try {
      const response = await fetch(request.path, {
        method: request.method,
        headers: Object.freeze({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(request.body),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isSupplierAccountManagementSuccessResponse(body)) {
        setSupplierAccountActionError(formatSupplierAccountManagementError(response.status))
        return
      }

      upsertSupplierAccount(body.data.account)
      setSupplierAccountActionStatus(request.successMessage)
    } catch {
      setSupplierAccountActionError('Could not update supplier account.')
    } finally {
      setSupplierAccountActionId(null)
    }
  }

  async function requestSupplierAccountDelete(account: SupplierAccountView): Promise<void> {
    setSupplierAccountActionError(null)
    setSupplierAccountActionStatus(null)

    if (adminSessionError) {
      setSupplierAccountActionError('Sign in as admin again before deleting supplier accounts.')
      return
    }

    const confirmed = window.confirm(`Permanently delete supplier account "${account.accountLabel}" from the database? This matches local CPA auth-file deletion and cannot be undone from this panel.`)

    if (!confirmed) {
      return
    }

    setSupplierAccountActionId(`delete:${account.id}`)

    try {
      const response = await fetch('/api/admin/supplier-accounts', {
        method: 'DELETE',
        headers: Object.freeze({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(Object.freeze({ supplierAccountId: account.id })),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isSupplierAccountDeleteSuccessResponse(body)) {
        setSupplierAccountActionError(formatSupplierAccountManagementError(response.status))
        return
      }

      setSupplierAccounts((currentAccounts) => Object.freeze(currentAccounts.filter((currentAccount) => currentAccount.id !== body.data.supplierAccountId)))
      setSupplierAccountDrafts((currentDrafts) => {
        const nextDrafts = { ...currentDrafts }
        delete nextDrafts[body.data.supplierAccountId]
        return Object.freeze(nextDrafts)
      })
      setSupplierAccountActionStatus(`Deleted ${account.accountLabel}.`)
    } catch {
      setSupplierAccountActionError('Could not delete supplier account.')
    } finally {
      setSupplierAccountActionId(null)
    }
  }

  async function submitSupplierAccountUpdate(account: SupplierAccountView): Promise<void> {
    setSupplierAccountActionError(null)
    setSupplierAccountActionStatus(null)

    const draft = supplierAccountDrafts[account.id]

    if (!draft) {
      setSupplierAccountActionError('Could not find editable account fields.')
      return
    }

    const accountLabel = draft.accountLabel.trim()
    const normalizedPlanTier = draft.planTier.trim().toLowerCase()
    const parsedRouteWeight = Number(draft.routeWeight)

    if (accountLabel.length === 0 || accountLabel.length > 120) {
      setSupplierAccountActionError('Account label must be 1-120 characters.')
      return
    }

    if (normalizedPlanTier.length > 0 && !PLAN_TIER_PATTERN.test(normalizedPlanTier)) {
      setSupplierAccountActionError('Pool tier must use lowercase letters, numbers, hyphen, or underscore.')
      return
    }

    if (!Number.isInteger(parsedRouteWeight) || parsedRouteWeight <= 0 || parsedRouteWeight > MAX_ROUTE_WEIGHT) {
      setSupplierAccountActionError('Route weight must be a whole number from 1 to 10,000.')
      return
    }

    await requestSupplierAccountMutation(`save:${account.id}`, {
      path: '/api/admin/supplier-accounts',
      method: 'PATCH',
      body: Object.freeze({
        supplierAccountId: account.id,
        accountLabel,
        planTier: normalizedPlanTier.length > 0 ? normalizedPlanTier : null,
        routeWeight: parsedRouteWeight,
      }),
      successMessage: `Saved ${accountLabel}.`,
    })
  }

  async function setSupplierAccountDisabled(account: SupplierAccountView, disabled: boolean): Promise<void> {
    await requestSupplierAccountMutation(`${disabled ? 'disable' : 'enable'}:${account.id}`, {
      path: '/api/admin/supplier-accounts',
      method: 'PATCH',
      body: Object.freeze({
        supplierAccountId: account.id,
        disabled,
      }),
      successMessage: `${disabled ? 'Disabled' : 'Enabled'} ${account.accountLabel}.`,
    })
  }

  async function refreshSupplierAccountHealth(account: SupplierAccountView): Promise<void> {
    await requestSupplierAccountMutation(`refresh:${account.id}`, {
      path: '/api/admin/supplier-accounts/refresh-health',
      method: 'POST',
      body: Object.freeze({
        supplierAccountId: account.id,
      }),
      successMessage: `Refreshed ${account.accountLabel}.`,
    })
  }

  const rechargeableBuyerUsers = adminUsers.filter(isRechargeableBuyerUser)
  const selectedTopUpBuyer = rechargeableBuyerUsers.find((user) => user.id === selectedBuyerUserId) ?? null

  return (
    <main
      className={embedded ? undefined : 'ws-main'}
      style={embedded ? ({ width: '100%' } as CSSProperties) : ({ '--ws-accent': '#231f20' } as CSSProperties)}
    >
      {!embedded && <WorkspaceHeader name="Control Plane" caption="Platform governance" />}

      <div className="ws-body" style={embedded ? { padding: 0, maxWidth: 'none' } : undefined}>
        {onBackToDashboard && (
          <button
            type="button"
            onClick={onBackToDashboard}
            style={{ alignSelf: 'flex-start', padding: '8px 12px', fontSize: 13 }}
          >
            Back to Dashboard
          </button>
        )}

        <StatusProbes />

        {adminSessionError && (
          <div className="ws-alert ws-alert-error" role="alert">
            {adminSessionError}
          </div>
        )}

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
            <span className="ws-badge-soon">Live management</span>
          </div>

          <div style={{ fontSize: 12, color: 'var(--fg-2)', marginBottom: 14 }}>
            Admin actions use your current signed-in admin session. Leave pool tier blank to remove an account from routing without deleting credentials.
          </div>

          {supplierAccountActionError && <div className="ws-alert ws-alert-error" role="alert">{supplierAccountActionError}</div>}
          {supplierAccountActionStatus && <div className="ws-alert ws-alert-success" role="status">{supplierAccountActionStatus}</div>}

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
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Weight</th>
                    <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Latency</th>
                    <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {supplierAccounts.map((account) => {
                    const draft = supplierAccountDrafts[account.id] ?? createSupplierAccountDraft(account)
                    const accountIsDisabled = account.status === 'disabled' || account.disabledAt !== null
                    const actionsAreDisabled = supplierAccountActionId !== null || adminSessionError !== null

                    return (
                      <tr key={account.id} style={{ borderTop: '1px solid var(--border-soft)', verticalAlign: 'top' }}>
                        <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', minWidth: 220 }}>
                          <div style={{ fontWeight: 600, marginBottom: 8 }}>{account.accountLabel}</div>
                          <input
                            aria-label={`Account label for ${account.accountLabel}`}
                            value={draft.accountLabel}
                            onChange={(event) => updateSupplierAccountDraft(account.id, Object.freeze({ accountLabel: event.target.value }))}
                            style={{ minHeight: 36 }}
                          />
                        </td>
                        <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>
                          <div>{account.provider}</div>
                          <div style={{ fontSize: 12, marginTop: 6 }}>{account.connectorType}</div>
                        </td>
                        <td aria-label={account.planTier ?? '—'} style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', minWidth: 140 }}>
                          <div style={{ marginBottom: 8 }}>{account.planTier ?? '—'}</div>
                          <input
                            aria-label={`Pool tier for ${account.accountLabel}`}
                            value={draft.planTier}
                            onChange={(event) => updateSupplierAccountDraft(account.id, Object.freeze({ planTier: event.target.value }))}
                            placeholder="plus / pro / max"
                            style={{ minHeight: 36 }}
                          />
                        </td>
                        <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{account.status} / {account.healthState}</td>
                        <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', minWidth: 110 }}>
                          <input
                            aria-label={`Route weight for ${account.accountLabel}`}
                            inputMode="numeric"
                            value={draft.routeWeight}
                            onChange={(event) => updateSupplierAccountDraft(account.id, Object.freeze({ routeWeight: event.target.value }))}
                            style={{ minHeight: 36 }}
                          />
                        </td>
                        <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{formatLatency(account.latencyEwmaMs)}</td>
                        <td style={{ padding: '12px 0', minWidth: 220 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            <button
                              type="button"
                              disabled={actionsAreDisabled}
                              onClick={() => void submitSupplierAccountUpdate(account)}
                              style={{ padding: '8px 10px', fontSize: 12 }}
                            >
                              {supplierAccountActionId === `save:${account.id}` ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              disabled={actionsAreDisabled}
                              onClick={() => void setSupplierAccountDisabled(account, !accountIsDisabled)}
                              style={{ padding: '8px 10px', fontSize: 12 }}
                            >
                              {supplierAccountActionId === `${accountIsDisabled ? 'enable' : 'disable'}:${account.id}`
                                ? 'Updating…'
                                : accountIsDisabled ? 'Enable' : 'Disable'}
                            </button>
                            <button
                              type="button"
                              disabled={actionsAreDisabled}
                              onClick={() => void refreshSupplierAccountHealth(account)}
                              style={{ padding: '8px 10px', fontSize: 12 }}
                            >
                              {supplierAccountActionId === `refresh:${account.id}` ? 'Refreshing…' : 'Refresh health'}
                            </button>
                            <button
                              type="button"
                              disabled={actionsAreDisabled}
                              onClick={() => void requestSupplierAccountDelete(account)}
                              style={{ padding: '8px 10px', fontSize: 12, borderColor: 'var(--ember-500)', color: 'var(--ember-500)' }}
                            >
                              {supplierAccountActionId === `delete:${account.id}` ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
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

          <form onSubmit={submitTopUp} autoComplete="off">
            <div className="ws-field">
              <div className="ws-label">Registered buyers</div>
              {adminUsersError ? (
                <div className="ws-alert ws-alert-error" role="alert">Could not load registered users.</div>
              ) : rechargeableBuyerUsers.length > 0 ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  {rechargeableBuyerUsers.map((user) => (
                    <div
                      key={user.id}
                      style={{
                        border: selectedBuyerUserId === user.id ? '1px solid var(--fg-1)' : '1px solid var(--border-soft)',
                        borderRadius: 12,
                        padding: 12,
                        display: 'grid',
                        gridTemplateColumns: '1fr auto',
                        gap: 12,
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div style={{ color: 'var(--fg-1)', fontWeight: 700 }}>{user.displayName}</div>
                        <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>{user.email ?? 'No email'}</div>
                        <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Balance {formatUsdCents(user.buyerWalletBalanceUsdCents ?? 0)}</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-pressed={selectedBuyerUserId === user.id}
                        onClick={() => {
                          setSelectedBuyerUserId(user.id)
                          setError(null)
                          setStatus(null)
                        }}
                      >
                        {selectedBuyerUserId === user.id ? 'Selected' : `Select ${user.displayName}`}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
                  {adminUsersLoaded ? 'No registered buyers with active cash wallets found.' : 'Loading registered buyers…'}
                </div>
              )}
              {selectedTopUpBuyer ? (
                <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 8 }}>
                  Selected buyer: {selectedTopUpBuyer.displayName} · current balance {formatUsdCents(selectedTopUpBuyer.buyerWalletBalanceUsdCents ?? 0)}
                </div>
              ) : null}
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

            {error && <div className="ws-alert ws-alert-error" role="alert">{error}</div>}
            {status && <div className="ws-alert ws-alert-success" role="status">{status}</div>}

            <button type="submit" disabled={isSubmitting || adminSessionError !== null || selectedTopUpBuyer === null}>
              {isSubmitting ? 'Topping up…' : 'Top up wallet'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
