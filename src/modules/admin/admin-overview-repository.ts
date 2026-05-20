import type { DatabaseClient } from '@/modules/database/postgres'

export type AdminOverviewSummary = Readonly<{
  activeSupplierAccounts: number
  healthySupplierAccounts: number
  degradedSupplierAccounts: number
  buyerWalletBalanceUsdCents: number
  supplierPayableBalanceUsdCents: number
  gatewayRequestsLast24h: number
  auditLogsLast24h: number
}>

export type AdminOverviewRepository = Readonly<{
  getAdminOverviewSummary: () => Promise<AdminOverviewSummary>
}>

type AdminOverviewRow = Readonly<{
  active_supplier_accounts: string | number
  healthy_supplier_accounts: string | number
  degraded_supplier_accounts: string | number
  buyer_wallet_balance_usd_cents: string | number
  supplier_payable_balance_usd_cents: string | number
  gateway_requests_last_24h: string | number
  audit_logs_last_24h: string | number
}>

export function createAdminOverviewRepository(client: DatabaseClient): AdminOverviewRepository {
  return Object.freeze({
    getAdminOverviewSummary: async () => {
      const result = await client.query<AdminOverviewRow>(`
SELECT
  COALESCE((
    SELECT COUNT(*)
    FROM supplier_accounts
    WHERE status = 'active'
  ), 0) AS active_supplier_accounts,
  COALESCE((
    SELECT COUNT(*)
    FROM supplier_accounts
    WHERE status = 'active'
      AND health_state = 'healthy'
  ), 0) AS healthy_supplier_accounts,
  COALESCE((
    SELECT COUNT(*)
    FROM supplier_accounts
    WHERE status = 'active'
      AND health_state = 'degraded'
  ), 0) AS degraded_supplier_accounts,
  COALESCE((
    SELECT SUM(balance_usd_cents)
    FROM wallets
    WHERE wallet_type = 'buyer_cash'
      AND currency = 'USD'
      AND status = 'active'
  ), 0) AS buyer_wallet_balance_usd_cents,
  COALESCE((
    SELECT SUM(balance_usd_cents)
    FROM wallets
    WHERE wallet_type = 'supplier_payable'
      AND currency = 'USD'
      AND status = 'active'
  ), 0) AS supplier_payable_balance_usd_cents,
  COALESCE((
    SELECT COUNT(*)
    FROM gateway_requests
    WHERE started_at >= NOW() - INTERVAL '24 hours'
  ), 0) AS gateway_requests_last_24h,
  COALESCE((
    SELECT COUNT(*)
    FROM audit_logs
    WHERE created_at >= NOW() - INTERVAL '24 hours'
  ), 0) AS audit_logs_last_24h
`)

      return mapAdminOverviewRow(result.rows[0])
    },
  })
}

function mapAdminOverviewRow(row: AdminOverviewRow | undefined): AdminOverviewSummary {
  return Object.freeze({
    activeSupplierAccounts: toSafeInteger(row?.active_supplier_accounts ?? 0),
    healthySupplierAccounts: toSafeInteger(row?.healthy_supplier_accounts ?? 0),
    degradedSupplierAccounts: toSafeInteger(row?.degraded_supplier_accounts ?? 0),
    buyerWalletBalanceUsdCents: toSafeInteger(row?.buyer_wallet_balance_usd_cents ?? 0),
    supplierPayableBalanceUsdCents: toSafeInteger(row?.supplier_payable_balance_usd_cents ?? 0),
    gatewayRequestsLast24h: toSafeInteger(row?.gateway_requests_last_24h ?? 0),
    auditLogsLast24h: toSafeInteger(row?.audit_logs_last_24h ?? 0),
  })
}

function toSafeInteger(value: string | number): number {
  const n = typeof value === 'string' ? parseIntegerString(value) : value

  if (!Number.isSafeInteger(n)) {
    throw new Error('admin_overview_repository_invalid_number')
  }

  return n
}

function parseIntegerString(value: string): number {
  if (!/^-?\d+$/.test(value)) {
    throw new Error('admin_overview_repository_invalid_number')
  }

  return Number(value)
}
