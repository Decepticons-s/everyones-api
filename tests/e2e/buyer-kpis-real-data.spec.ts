import { expect, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const poolsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
    Object.freeze({ tier: 'pro', label: 'Pro pool', inputUsdCentsPer1k: 2, outputUsdCentsPer1k: 7, availableAccountCount: 1, status: 'active' }),
  ]),
})

const sessionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Plus pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
    Object.freeze({ id: '90000000-0000-4000-8000-000000000702', status: 'failed', account: 'Pro pool', tokens: 0, costUsdCents: 0, durationSeconds: 4 }),
  ]),
})

const transactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 42, transactions: Object.freeze([]) }),
})

test('dashboard buyer KPI cards render sessions and average price from real dashboard APIs', async ({ page }) => {
  await page.route('**/api/buyer/wallet*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })
  await page.route('**/api/buyer/pools*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })
  await page.route('**/api/buyer/sessions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionsSuccess) })
  })
  await page.route('**/api/buyer/transactions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transactionsSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  const sessionsCard = page.locator('.card').filter({ hasText: 'Sessions started' })
  await expect(sessionsCard.getByText('2', { exact: true })).toBeVisible()
  await expect(sessionsCard).not.toContainText('14')
  await expect(sessionsCard).not.toContainText('+ 4')

  const averagePriceCard = page.locator('.card').filter({ hasText: 'Avg. price · 1k' })
  await expect(averagePriceCard.getByText('$0.05', { exact: true })).toBeVisible()
  await expect(averagePriceCard).not.toContainText('¥')
  await expect(averagePriceCard).not.toContainText('0.19')

  await expect(page.locator('.card .spark-bar-item')).toHaveCount(0)
})
