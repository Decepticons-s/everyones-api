import { expect, type Page, test } from '@playwright/test'

const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000811'

async function signInAsSupplier(page: Page): Promise<void> {
  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
}

test('seller dashboard renders earnings stats from the real supplier earnings API', async ({ page }) => {
  await page.route('/api/suppliers/accounts', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accounts: [] }),
    })
  })
  await page.route('/api/suppliers/earnings', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          payableBalanceUsdCents: 2468,
          earnedLast7dUsdCents: 2100,
          platformFeeLast7dUsdCents: 900,
          hostedSessionsLast7d: 2,
          activeAccountCount: 1,
        },
      }),
    })
  })

  await signInAsSupplier(page)
  await page.goto('/dashboard')

  await expect(page.getByText('1 account active.')).toBeVisible()
  await expect(page.getByText('earned this week.')).toBeVisible()

  const balanceCard = page.locator('.card').filter({ hasText: 'Balance' })
  const earnedCard = page.locator('.card').filter({ hasText: 'Earned · 7d' })
  const platformFeeCard = page.locator('.card').filter({ hasText: 'Platform fee · 7d' })
  const sessionsHostedCard = page.locator('.card').filter({ hasText: 'Sessions hosted' })

  await expect(balanceCard).toContainText('$24.68')
  await expect(earnedCard).toContainText('$21.00')
  await expect(platformFeeCard).toContainText('$9.00')
  await expect(sessionsHostedCard).toContainText('2')

  await expect(balanceCard.locator('.spark-bar-item')).toHaveCount(0)
  await expect(earnedCard.locator('.spark-bar-item')).toHaveCount(0)
  await expect(platformFeeCard.locator('.spark-bar-item')).toHaveCount(0)
  await expect(sessionsHostedCard.locator('.spark-bar-item')).toHaveCount(0)

  await expect(page.locator('body')).not.toContainText('¥84.20')
  await expect(page.locator('body')).not.toContainText('1,284.40')
  await expect(sessionsHostedCard).not.toContainText('42')
})

test('seller dashboard shows a safe earnings error state', async ({ page }) => {
  await page.route('/api/suppliers/accounts', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ accounts: [] }),
    })
  })
  await page.route('/api/suppliers/earnings', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }),
    })
  })

  await signInAsSupplier(page)
  await page.goto('/dashboard')

  await expect(page.getByText('Seller earnings data is temporarily unavailable.')).toBeVisible()
  await expect(page.locator('.card').filter({ hasText: 'Balance' })).toContainText('unavailable')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
