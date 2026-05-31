import { expect, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' })
})

function getTierFromRequestBody(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !('tier' in value) || typeof value.tier !== 'string') {
    throw new Error('Expected tier in POST body')
  }

  return value.tier
}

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

test('dashboard buyer pool launch selects the clicked tier and refreshes data', async ({ page }) => {
  let walletRequestCount = 0
  let poolsRequestCount = 0
  let postedTiers: readonly string[] = []

  await page.route('/api/buyer/wallet', async (route) => {
    walletRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { balanceUsdCents: 12345, selectedTier: walletRequestCount > 1 ? 'plus' : 'pro' }
      })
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

  await page.route('/api/buyer/pool', async (route) => {
    expect(route.request().method()).toBe('POST')
    const tier = getTierFromRequestBody(route.request().postDataJSON())
    postedTiers = Object.freeze([...postedTiers, tier])
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { selectedTier: tier } })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.locator('.card').filter({ hasText: 'Plus pool' }).getByRole('button', { name: 'Select pool' }).click()

  await expect.poll(() => postedTiers).toEqual(['plus'])
  await expect.poll(() => walletRequestCount).toBeGreaterThan(1)
  await expect.poll(() => poolsRequestCount).toBeGreaterThan(1)
  await expect(page.getByText('Selected Plus pool.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Buyer wallet' }).getByText('plus', { exact: true })).toBeVisible()
})

test('dashboard buyer pool launch asks for an API key when none exists', async ({ page }) => {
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
      body: JSON.stringify({
        success: true,
        data: [
          { tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }
        ]
      })
    })
  })

  await page.route('/api/buyer/pool', async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: 'buyer_api_key_required' })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.locator('.card').filter({ hasText: 'Plus pool' }).getByRole('button', { name: 'Select pool' }).click()

  await expect(page.getByText('Create an API key in Console before starting a session.')).toBeVisible()
})

test('dashboard buyer pool launch shows a safe error when tier selection fails', async ({ page }) => {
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
      body: JSON.stringify({
        success: true,
        data: [
          { tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }
        ]
      })
    })
  })

  await page.route('/api/buyer/pool', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: 'database password leaked in driver error' })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.locator('.card').filter({ hasText: 'Plus pool' }).getByRole('button', { name: 'Select pool' }).click()

  await expect(page.getByText('Could not select that pool.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('database password leaked')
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

  await expect(page.getByRole('alert').filter({ hasText: 'Could not load available pools.' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('upstream_unavailable')
})
