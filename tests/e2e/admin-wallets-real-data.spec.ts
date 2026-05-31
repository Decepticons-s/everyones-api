import { expect, test } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000951'

const supplierAccountsEmpty = Object.freeze({ success: true, data: [] })

const walletsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({
      id: '80000000-0000-4000-8000-000000000951',
      userId: '10000000-0000-4000-8000-000000000921',
      userDisplayName: 'Buyer One',
      walletType: 'buyer_cash',
      currency: 'USD',
      status: 'active',
      balanceUsdCents: 12500,
      updatedAt: '2026-05-20T10:00:00.000Z',
    }),
    Object.freeze({
      id: '80000000-0000-4000-8000-000000000952',
      userId: '10000000-0000-4000-8000-000000000922',
      userDisplayName: 'Supplier One',
      walletType: 'supplier_payable',
      currency: 'USD',
      status: 'active',
      balanceUsdCents: 7800,
      updatedAt: '2026-05-20T11:00:00.000Z',
    }),
  ],
})

test.beforeEach(async ({ page }) => {
  await page.route('/api/admin/supplier-accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierAccountsEmpty) })
  })
})

test('admin page renders wallet visibility from the real admin wallets API', async ({ page }) => {
  let walletsRequestCount = 0
  await page.route('/api/admin/wallets', async (route) => {
    walletsRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletsSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Billing & wallets' })
  await expect(region.getByRole('heading', { name: 'Billing & wallets' })).toBeVisible()
  await expect(region.getByText('Buyer One')).toBeVisible()
  await expect(region.getByText('Supplier One')).toBeVisible()
  await expect(region.getByText('buyer_cash')).toBeVisible()
  await expect(region.getByText('supplier_payable')).toBeVisible()
  await expect(region.getByText('$125.00')).toBeVisible()
  await expect(region.getByText('$78.00')).toBeVisible()
  await expect(region.getByText('active')).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText('buyer@test.com')
  await expect(page.locator('body')).not.toContainText('supplier@test.com')
  expect(walletsRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe wallet visibility error', async ({ page }) => {
  await page.route('/api/admin/wallets', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Billing & wallets' })
  await expect(region.getByRole('alert')).toContainText('Could not load wallets.')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
