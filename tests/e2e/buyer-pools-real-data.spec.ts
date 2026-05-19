import { expect, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' })
})

test('dashboard buyer available accounts render from the real pools API', async ({ page }) => {
  let poolsRequestCount = 0

  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(walletSuccess)
    })
  })

  await page.route('/api/buyer/pools', async (route) => {
    poolsRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: [
          { tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' },
          { tier: 'max', label: 'Max pool', inputUsdCentsPer1k: 3, outputUsdCentsPer1k: 8, availableAccountCount: 0, status: 'idle' }
        ]
      })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Plus pool')).toBeVisible()
  await expect(page.getByText('Max pool')).toBeVisible()
  await expect(page.getByText('$0.03').first()).toBeVisible()
  await expect(page.getByText('2 accounts available')).toBeVisible()
  await expect(page.getByText('No healthy accounts')).toBeVisible()
  await expect(page.locator('.card').filter({ hasText: 'Max pool' }).getByRole('button', { name: 'Unavailable' })).toBeDisabled()
  await expect(page.locator('body')).not.toContainText('Perplexity Pro')
  expect(poolsRequestCount).toBeGreaterThan(0)
})

test('dashboard buyer available accounts show an empty state when no pools are active', async ({ page }) => {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(walletSuccess)
    })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [] })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('No pools available yet')).toBeVisible()
})

test('dashboard buyer available accounts show a safe error when pools fail to load', async ({ page }) => {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(walletSuccess)
    })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: 'upstream_unavailable' })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByText('Could not load available pools.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('upstream_unavailable')
})
