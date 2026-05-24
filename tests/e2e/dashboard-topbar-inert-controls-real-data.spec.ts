import { expect, type Page, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'
const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000921'

const buyerWalletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const buyerPoolsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
  ]),
})

const buyerSessionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
  ]),
})

const buyerTransactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 42, transactions: Object.freeze([]) }),
})

const supplierEarningsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({
    payableBalanceUsdCents: 2468,
    earnedLast7dUsdCents: 2100,
    platformFeeLast7dUsdCents: 900,
    hostedSessionsLast7d: 2,
    activeAccountCount: 1,
  }),
})

const supplierSessionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ id: '90000000-0000-4000-8000-000000000921', status: 'complete', buyer: 'Mira Sato', tokens: 3300, earnedUsdCents: 12, durationSeconds: 65 }),
  ]),
})

async function mockBuyerDashboardReads(page: Page): Promise<void> {
  await page.route('**/api/buyer/wallet*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerWalletSuccess) })
  })
  await page.route('**/api/buyer/pools*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerPoolsSuccess) })
  })
  await page.route('**/api/buyer/sessions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerSessionsSuccess) })
  })
  await page.route('**/api/buyer/transactions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerTransactionsSuccess) })
  })
}

async function mockSellerDashboardReads(page: Page): Promise<void> {
  await page.route('**/api/suppliers/accounts*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ accounts: [] }) })
  })
  await page.route('**/api/suppliers/earnings*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierEarningsSuccess) })
  })
  await page.route('**/api/suppliers/sessions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSessionsSuccess) })
  })
}

test('buyer dashboard hides inert topbar controls until search and notifications are real', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  const topbar = page.locator('header.topbar')
  await expect(page.getByText('Plus pool')).toBeVisible()
  await expect(page.getByText('Find tokens · pay-as-you-go', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).toBeVisible()
  await expect(topbar.locator('.avatar')).toHaveAttribute('title', 'Buyer account')
  await expect(topbar.locator('.avatar')).toHaveText('B')
  await expect(page.locator('.app-content')).not.toContainText('Good evening, Wei.')
  await expect(page.locator('.app-content')).not.toContainText('Wednesday · 28 May')
  await expect(topbar.locator('input')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Notifications' })).toHaveCount(0)
  await expect(topbar.locator('kbd')).toHaveCount(0)
})

test('buyer dashboard hides inert section links until destination routes are real', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByRole('heading', { name: 'Available accounts' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent sessions' })).toBeVisible()
  await expect(page.locator('a:not([href])').filter({ hasText: /^View all/ })).toHaveCount(0)
  await expect(page.locator('a:not([href])').filter({ hasText: /^Full history/ })).toHaveCount(0)
})

test('seller dashboard hides inert topbar controls until search and notifications are real', async ({ page }) => {
  await mockSellerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
  await page.goto('/dashboard')

  await expect(page.getByText('Mira Sato')).toBeVisible()
  await expect(page.locator('header.topbar input')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Notifications' })).toHaveCount(0)
  await expect(page.locator('header.topbar kbd')).toHaveCount(0)
})

test('seller dashboard does not show hardcoded mock identity or date', async ({ page }) => {
  await mockSellerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
  await page.goto('/dashboard')

  const topbar = page.locator('header.topbar')
  await expect(topbar.locator('.avatar')).toHaveAttribute('title', 'Seller account')
  await expect(topbar.locator('.avatar')).toHaveText('S')
  await expect(topbar.locator('.avatar')).not.toHaveAttribute('title', 'Lin Wei')
  await expect(topbar.locator('.avatar')).not.toHaveText('LW')
  await expect(page.locator('.app-content')).not.toContainText('Good evening, Wei.')
  await expect(page.locator('.app-content')).not.toContainText('Wednesday · 28 May')
  await expect(page.getByRole('heading', { name: 'Seller workspace' })).toBeVisible()
})
