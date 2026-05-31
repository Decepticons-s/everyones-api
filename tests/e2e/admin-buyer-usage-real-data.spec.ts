import { expect, test, type Page } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000951'

const overviewSuccess = Object.freeze({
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
const emptySuccess = Object.freeze({ success: true, data: [] })
const walletsSuccess = Object.freeze({ success: true, data: [] })
const buyerUsageSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({
      buyerUserId: '10000000-0000-4000-8000-000000000921',
      buyerDisplayName: 'Buyer One',
      keyId: '70000000-0000-4000-8000-000000000921',
      keyPrefix: 'eak_buyone01',
      keyName: 'Production app',
      keyStatus: 'active',
      selectedTier: 'pro',
      requestCount: 12,
      spentUsdCents: 345,
      lastRequestAt: '2026-05-20T12:00:00.000Z',
      lastUsedAt: '2026-05-20T12:01:00.000Z',
    }),
  ],
  meta: Object.freeze({ limit: 100 }),
})

async function routeAdminShellApis(page: Page): Promise<void> {
  await page.route('/api/admin/overview', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overviewSuccess) })
  })
  await page.route('/api/admin/wallets', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletsSuccess) })
  })
  await page.route('/api/admin/audit-logs', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySuccess) })
  })
  await page.route('/api/admin/supplier-accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySuccess) })
  })
}

test('admin page renders buyer usage from the real admin buyer usage API', async ({ page }) => {
  let usageRequestCount = 0
  await routeAdminShellApis(page)
  await page.route('/api/admin/buyer-usage', async (route) => {
    usageRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerUsageSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Buyer usage' })
  await expect(region.getByRole('heading', { name: 'Buyer usage' })).toBeVisible()
  await expect(region.getByText('Buyer One')).toBeVisible()
  await expect(region.getByText('Production app')).toBeVisible()
  await expect(region.getByText('eak_buyone01')).toBeVisible()
  await expect(region.getByRole('cell', { name: 'pro', exact: true })).toBeVisible()
  await expect(region.getByRole('cell', { name: '12', exact: true })).toBeVisible()
  await expect(region.getByText('$3.45')).toBeVisible()
  await expect(region.getByText('Showing up to 100 buyer keys.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('keyHash')
  await expect(page.locator('body')).not.toContainText('buyer@test.com')
  expect(usageRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe buyer usage error', async ({ page }) => {
  await routeAdminShellApis(page)
  await page.route('/api/admin/buyer-usage', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Buyer usage' })
  await expect(region.getByRole('alert')).toContainText('Could not load buyer usage.')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
