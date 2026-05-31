import { expect, test } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000951'

const supplierAccountsEmpty = Object.freeze({ success: true, data: [] })
const walletsEmpty = Object.freeze({ success: true, data: [] })
const auditLogsEmpty = Object.freeze({ success: true, data: [] })
const overviewEmpty = Object.freeze({
  success: true,
  data: Object.freeze({
    activeSupplierAccounts: 0,
    healthySupplierAccounts: 0,
    degradedSupplierAccounts: 0,
    buyerWalletBalanceUsdCents: 0,
    supplierPayableBalanceUsdCents: 0,
    gatewayRequestsLast24h: 0,
    auditLogsLast24h: 0,
  }),
})

const readinessDetailsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({
    status: 'degraded',
    dependencies: Object.freeze([
      Object.freeze({ name: 'database', status: 'up', message: null }),
      Object.freeze({ name: 'redis', status: 'down', message: 'redis_unavailable' }),
    ]),
    supplierConnector: Object.freeze({ sidecarReadiness: 'sidecar_config_missing_fail_closed' }),
  }),
})

test.beforeEach(async ({ page }) => {
  await page.route('/api/admin/supplier-accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierAccountsEmpty) })
  })
  await page.route('/api/admin/wallets', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletsEmpty) })
  })
  await page.route('/api/admin/audit-logs', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(auditLogsEmpty) })
  })
  await page.route('/api/admin/overview', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overviewEmpty) })
  })
})

test('admin page renders operator readiness details from the real admin readiness API', async ({ page }) => {
  let readinessRequestCount = 0
  await page.route('/api/admin/readiness-details', async (route) => {
    readinessRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readinessDetailsSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Operator readiness details' })
  await expect(region.getByRole('heading', { name: 'Operator readiness details' })).toBeVisible()
  const table = region.getByRole('table', { name: 'Readiness dependency statuses' })
  await expect(table).toBeVisible()
  await expect(table.getByRole('columnheader', { name: 'Dependency' })).toBeVisible()
  await expect(table.getByRole('columnheader', { name: 'Status' })).toBeVisible()
  await expect(table.getByRole('columnheader', { name: 'Message' })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'database' })).toBeVisible()
  await expect(table.getByRole('rowheader', { name: 'redis' })).toBeVisible()
  await expect(region.getByText('degraded', { exact: true })).toBeVisible()
  await expect(region.getByText('up', { exact: true })).toBeVisible()
  await expect(region.getByText('down', { exact: true })).toBeVisible()
  await expect(region.getByText('redis_unavailable', { exact: true })).toBeVisible()
  await expect(region.getByText('sidecar_config_missing_fail_closed', { exact: true })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('credential sentinel')
  await expect(page.locator('body')).not.toContainText('kms://')
  expect(readinessRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe operator readiness error', async ({ page }) => {
  await page.route('/api/admin/readiness-details', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'readiness credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Operator readiness details' })
  await expect(region.getByRole('alert')).toContainText('Could not load operator readiness details.')
  await expect(page.locator('body')).not.toContainText('readiness credential sentinel')
})
