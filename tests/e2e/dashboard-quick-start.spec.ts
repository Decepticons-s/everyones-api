import { expect, type Page, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const poolsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
  ],
})

const sessionsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
  ],
})

const transactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 42, transactions: [] }),
})

async function mockBuyerDashboardReads(page: Page): Promise<void> {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionsSuccess) })
  })

  await page.route('/api/buyer/transactions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transactionsSuccess) })
  })
}

test('buyer Quick start opens the API console from the dashboard', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).toBeVisible()
  await page.getByRole('button', { name: 'Quick start' }).click()

  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
  await expect(page.getByText('Test the gateway with a buyer key. Keys stay in browser state')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Credentials' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Chat completion' })).toBeVisible()
  await expect(page.getByText('/api/v1/chat/completions')).toBeVisible()
})
