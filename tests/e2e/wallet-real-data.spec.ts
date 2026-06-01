import { expect, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'
const BUYER_EMAIL = 'production-buyer@example.com'
const BUYER_DISPLAY_NAME = 'Production Buyer'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' })
})

test('dashboard buyer wallet renders balance from the real wallet API', async ({ page }) => {
  let walletRequestCount = 0

  await page.route('/api/buyer/wallet', async (route) => {
    walletRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(walletSuccess)
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()
  const walletNavItem = page.getByRole('button', { name: 'Wallet' })
  await walletNavItem.click()

  const walletRegion = page.getByRole('region', { name: 'Buyer wallet' })
  await expect(walletRegion.getByText('$123.45')).toBeVisible()
  await expect(walletRegion.getByText('Selected tier')).toBeVisible()
  await expect(walletRegion.getByText('pro')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('¥142.60')
  expect(walletRequestCount).toBeGreaterThan(0)
})

test('dashboard buyer wallet shows an actionable error when the wallet API fails', async ({ page }) => {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: 'upstream_unavailable' })
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Wallet' }).click()

  const walletRegion = page.getByRole('region', { name: 'Buyer wallet' })
  await expect(walletRegion.getByRole('alert')).toContainText('Could not load wallet balance.')
  await expect(walletRegion).not.toContainText('upstream_unavailable')
})

test('admin can submit a top-up and see the updated real balance', async ({ page }) => {
  let requestBody: unknown = null

  await page.route('/api/admin/users', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: [
          {
            id: BUYER_USER_ID,
            email: BUYER_EMAIL,
            displayName: BUYER_DISPLAY_NAME,
            status: 'active',
            roles: ['buyer', 'supplier'],
            buyerWalletStatus: 'active',
            buyerWalletBalanceUsdCents: 10000,
            createdAt: '2026-06-01T10:00:00.000Z',
            lastLoginAt: null,
          },
        ],
        meta: { limit: 100 },
      })
    })
  })

  await page.route('/api/admin/wallets/topup', async (route) => {
    requestBody = route.request().postDataJSON()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { balanceUsdCents: 15000 } })
    })
  })

  await page.goto('/api/auth/dev-session?roles=admin')
  await page.goto('/dashboard')

  const topUpRegion = page.getByRole('region', { name: 'Buyer wallet top-up' })
  await expect(topUpRegion.getByText(BUYER_DISPLAY_NAME, { exact: true })).toBeVisible()
  await expect(topUpRegion.getByText(BUYER_EMAIL)).toBeVisible()
  await expect(topUpRegion.getByText('$100.00')).toBeVisible()
  await topUpRegion.getByRole('button', { name: `Select ${BUYER_DISPLAY_NAME}` }).click()
  await topUpRegion.getByLabel('Amount, USD cents').fill('5000')
  await topUpRegion.getByRole('button', { name: 'Top up wallet' }).click()

  await expect(topUpRegion.getByRole('status')).toContainText('Updated balance: $150.00')
  expect(requestBody).toEqual({ buyerUserId: BUYER_USER_ID, amountUsdCents: 5000 })
})

test('admin top-up form uses neutral input placeholders', async ({ page }) => {
  await page.route('/api/admin/users', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [], meta: { limit: 100 } })
    })
  })

  await page.goto('/api/auth/dev-session?roles=admin')
  await page.goto('/dashboard')

  const topUpRegion = page.getByRole('region', { name: 'Buyer wallet top-up' })
  await expect(topUpRegion.getByText('No registered buyers with active cash wallets found.')).toBeVisible()
  await expect(topUpRegion.getByLabel('Buyer user ID')).toHaveCount(0)
  await expect(topUpRegion.getByLabel('Amount, USD cents')).toHaveAttribute('placeholder', 'Enter whole-cent amount')
  await expect(topUpRegion.getByLabel('Amount, USD cents')).not.toHaveAttribute('placeholder', '5000')
})

test('admin top-up form validates amount before calling the API', async ({ page }) => {
  let topUpRequestCount = 0

  await page.route('/api/admin/users', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: [
          {
            id: BUYER_USER_ID,
            email: BUYER_EMAIL,
            displayName: BUYER_DISPLAY_NAME,
            status: 'active',
            roles: ['buyer'],
            buyerWalletStatus: 'active',
            buyerWalletBalanceUsdCents: 10000,
            createdAt: '2026-06-01T10:00:00.000Z',
            lastLoginAt: null,
          },
        ],
        meta: { limit: 100 },
      })
    })
  })

  await page.route('/api/admin/wallets/topup', async (route) => {
    topUpRequestCount += 1
    await route.fulfill({ status: 500, body: '{}' })
  })

  await page.goto('/api/auth/dev-session?roles=admin')
  await page.goto('/dashboard')

  const topUpRegion = page.getByRole('region', { name: 'Buyer wallet top-up' })
  await topUpRegion.getByRole('button', { name: `Select ${BUYER_DISPLAY_NAME}` }).click()
  await topUpRegion.getByLabel('Amount, USD cents').fill('0')
  await topUpRegion.getByRole('button', { name: 'Top up wallet' }).click()

  await expect(topUpRegion.getByRole('alert')).toContainText('Enter a positive whole-cent amount.')
  expect(topUpRequestCount).toBe(0)
})
