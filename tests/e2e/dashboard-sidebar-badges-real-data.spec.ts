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

test('buyer sidebar does not show mock nav badges without a real count source', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  const myLogsItem = page.getByRole('button', { name: 'My logs' })
  await expect(myLogsItem).toBeVisible()
  await expect(myLogsItem).not.toContainText('4')
})

test('seller sidebar does not show mock nav badges without a real count source', async ({ page }) => {
  await mockSellerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
  await page.goto('/dashboard')

  const myAccountsItem = page.getByRole('button', { name: 'My accounts' })
  const logsItem = page.getByRole('button', { name: 'Logs' })

  await expect(myAccountsItem).toBeVisible()
  await expect(logsItem).toBeVisible()
  await expect(myAccountsItem).not.toContainText('3')
  await expect(logsItem).not.toContainText('12')
})
