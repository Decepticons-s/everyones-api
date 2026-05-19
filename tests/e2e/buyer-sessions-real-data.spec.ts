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

test('dashboard buyer recent sessions render from the real sessions API', async ({ page }) => {
  let sessionsRequestCount = 0

  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    sessionsRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: [
          { id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 },
          { id: '90000000-0000-4000-8000-000000000702', status: 'failed', account: 'Max pool', tokens: 0, costUsdCents: 0, durationSeconds: 4 }
        ]
      })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Pro pool')).toBeVisible()
  await expect(page.getByText('3,210')).toBeVisible()
  await expect(page.getByText('− $0.17')).toBeVisible()
  await expect(page.getByText('1m 05s')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('claude-pro-7b21')
  expect(sessionsRequestCount).toBeGreaterThan(0)
})

test('dashboard buyer recent sessions show an empty state when history is empty', async ({ page }) => {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('No recent sessions yet')).toBeVisible()
})

test('dashboard buyer recent sessions show a safe error when sessions fail to load', async ({ page }) => {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'upstream_unavailable' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Could not load recent sessions.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('upstream_unavailable')
})
