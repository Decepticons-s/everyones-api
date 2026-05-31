import { expect, test } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000951'

const supplierAccountsEmpty = Object.freeze({ success: true, data: [] })
const walletsEmpty = Object.freeze({ success: true, data: [] })
const auditLogsEmpty = Object.freeze({ success: true, data: [] })

const overviewSuccess = Object.freeze({
  success: true,
  data: Object.freeze({
    activeSupplierAccounts: 3,
    healthySupplierAccounts: 2,
    degradedSupplierAccounts: 1,
    buyerWalletBalanceUsdCents: 12500,
    supplierPayableBalanceUsdCents: 7800,
    gatewayRequestsLast24h: 9,
    auditLogsLast24h: 4,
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
})

test('admin page renders platform overview from the real admin overview API', async ({ page }) => {
  let overviewRequestCount = 0
  await page.route('/api/admin/overview', async (route) => {
    overviewRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overviewSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Platform overview' })
  await expect(region.getByRole('heading', { name: 'Platform overview' })).toBeVisible()
  await expect(region.getByText('Active suppliers')).toBeVisible()
  await expect(region.getByText('3', { exact: true })).toBeVisible()
  await expect(region.getByText('Healthy suppliers')).toBeVisible()
  await expect(region.getByText('2', { exact: true })).toBeVisible()
  await expect(region.getByText('Degraded suppliers')).toBeVisible()
  await expect(region.getByText('1', { exact: true })).toBeVisible()
  await expect(region.getByText('Buyer wallet balance')).toBeVisible()
  await expect(region.getByText('$125.00')).toBeVisible()
  await expect(region.getByText('Supplier payable')).toBeVisible()
  await expect(region.getByText('$78.00')).toBeVisible()
  await expect(region.getByText('Gateway requests · 24h')).toBeVisible()
  await expect(region.getByText('9', { exact: true })).toBeVisible()
  await expect(region.getByText('Audit logs · 24h')).toBeVisible()
  await expect(region.getByText('4', { exact: true })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('admin-secret@test.com')
  await expect(page.locator('body')).not.toContainText('kms://')
  await expect(page.locator('body')).not.toContainText('metadata')
  expect(overviewRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe platform overview error', async ({ page }) => {
  await page.route('/api/admin/overview', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Platform overview' })
  await expect(region.getByRole('alert')).toContainText('Could not load platform overview.')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
