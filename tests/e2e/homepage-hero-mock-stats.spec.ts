import { expect, test } from '@playwright/test'

test('homepage hero illustration does not show unsupported fixed earnings metrics', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const heroIllustration = page.locator('.lp-hero-illus')
  await expect(heroIllustration).toBeVisible()
  await expect(heroIllustration.locator('.lp-illus-value')).toContainText('Live usage based')
  await expect(heroIllustration).not.toContainText('¥ 84.20')
  await expect(heroIllustration).not.toContainText('+ 12.4%')
})

test('homepage seller card does not show unsupported typical earnings ranges', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  await expect(sellerCard.locator('.lp-earnings-value')).toHaveText(/\S/)
  await expect(sellerCard).not.toContainText('Typical earnings')
  await expect(sellerCard).not.toContainText(/¥\s*38\s*–\s*84/)
})

test('homepage Chinese seller card does not show unsupported typical earnings ranges', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lang', 'zh'))

  await page.goto('/')

  const sellerCard = page.getByTestId('homepage-seller-card')
  await expect(sellerCard.locator('.lp-earnings-value')).toHaveText(/\S/)
  await expect(sellerCard).not.toContainText('典型收益')
  await expect(sellerCard).not.toContainText(/¥\s*38\s*–\s*84/)
})
