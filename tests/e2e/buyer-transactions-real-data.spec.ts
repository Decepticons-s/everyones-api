import { expect, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' })
})

const poolsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' })
  ]
})

const sessionsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 })
  ]
})

async function mockBuyerDashboardReads(page: import('@playwright/test').Page): Promise<void> {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionsSuccess) })
  })
}

test('dashboard buyer wallet renders transaction history and spent summary from the real transactions API', async ({ page }) => {
  let transactionsRequestCount = 0
  await mockBuyerDashboardReads(page)
  await page.route('/api/buyer/transactions', async (route) => {
    transactionsRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          spentLast7dUsdCents: 42,
          transactions: [
            { id: '70000000-0000-4000-8000-000000000701', amountUsdCents: -17, balanceAfterUsdCents: 12328, reason: 'request_charge', gatewayRequestId: '90000000-0000-4000-8000-000000000701', createdAt: '2026-05-20T10:01:06.000Z' },
            { id: '70000000-0000-4000-8000-000000000702', amountUsdCents: 5000, balanceAfterUsdCents: 12345, reason: 'admin_topup', gatewayRequestId: null, createdAt: '2026-05-19T10:01:06.000Z' }
          ]
        }
      })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Spent · 7d')).toBeVisible()
  await expect(page.getByText('$0.42')).toBeVisible()
  const transactionsRegion = page.getByRole('region', { name: 'Wallet transactions' })
  await expect(transactionsRegion.getByText('Request charge')).toBeVisible()
  await expect(transactionsRegion.getByText('Admin top-up')).toBeVisible()
  await expect(transactionsRegion.getByText('− $0.17')).toBeVisible()
  await expect(transactionsRegion.getByText('+ $50.00')).toBeVisible()
  await expect(transactionsRegion.getByText('Balance $123.28')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('¥11.40')
  expect(transactionsRequestCount).toBeGreaterThan(0)
})

test('dashboard buyer wallet transactions show an empty state', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await page.route('/api/buyer/transactions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { spentLast7dUsdCents: 0, transactions: [] } }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('No wallet activity yet')).toBeVisible()
})

test('dashboard buyer wallet transactions show a safe error when transactions fail to load', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await page.route('/api/buyer/transactions', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'upstream_unavailable' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Could not load wallet activity.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('upstream_unavailable')
})
