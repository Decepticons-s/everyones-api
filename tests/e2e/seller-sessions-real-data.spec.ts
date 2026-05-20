import { expect, type Page, test } from '@playwright/test'

const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000921'

const earningsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({
    payableBalanceUsdCents: 2468,
    earnedLast7dUsdCents: 2100,
    platformFeeLast7dUsdCents: 900,
    hostedSessionsLast7d: 2,
    activeAccountCount: 1,
  }),
})

async function signInAsSupplier(page: Page): Promise<void> {
  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
}

async function mockSellerShell(page: Page): Promise<void> {
  await page.route('/api/suppliers/accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ accounts: [] }) })
  })

  await page.route('/api/suppliers/earnings', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(earningsSuccess) })
  })
}

test('seller dashboard recent sessions render from the real supplier sessions API', async ({ page }) => {
  let sessionsRequestCount = 0

  await mockSellerShell(page)
  await page.route('/api/suppliers/sessions', async (route) => {
    sessionsRequestCount += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: [
          { id: '90000000-0000-4000-8000-000000000921', status: 'complete', buyer: 'Mira Sato', tokens: 3300, earnedUsdCents: 12, durationSeconds: 65 },
          { id: '90000000-0000-4000-8000-000000000922', status: 'failed', buyer: 'Other Buyer', tokens: 0, earnedUsdCents: 0, durationSeconds: 4 },
        ],
      }),
    })
  })

  await signInAsSupplier(page)
  await page.goto('/dashboard')

  await expect(page.getByText('Mira Sato')).toBeVisible()
  await expect(page.getByText('3,300')).toBeVisible()
  await expect(page.getByText('+ $0.12')).toBeVisible()
  await expect(page.getByText('1m 05s')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('m-7b21-0042')
  await expect(page.locator('body')).not.toContainText('¥6.24')
  expect(sessionsRequestCount).toBeGreaterThan(0)
})

test('seller dashboard recent sessions show an empty state when history is empty', async ({ page }) => {
  await mockSellerShell(page)
  await page.route('/api/suppliers/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) })
  })

  await signInAsSupplier(page)
  await page.goto('/dashboard')

  await expect(page.getByText('No recent hosted sessions yet')).toBeVisible()
})

test('seller dashboard recent sessions show a safe error when sessions fail to load', async ({ page }) => {
  await mockSellerShell(page)
  await page.route('/api/suppliers/sessions', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await signInAsSupplier(page)
  await page.goto('/dashboard')

  await expect(page.getByText('Could not load recent hosted sessions.')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
