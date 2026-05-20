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
