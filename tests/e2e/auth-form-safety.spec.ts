import { expect, test } from '@playwright/test'

test('login form has a safe non-JavaScript POST fallback', async ({ page }) => {
  await page.goto('/login')

  const form = page.locator('form')
  await expect(form).toHaveAttribute('method', 'post')
  await expect(form).toHaveAttribute('action', /\/api\/auth\/login$/)
})

test('register form has a safe non-JavaScript POST fallback', async ({ page }) => {
  await page.goto('/register')

  const form = page.locator('form')
  await expect(form).toHaveAttribute('method', 'post')
  await expect(form).toHaveAttribute('action', /\/api\/auth\/register$/)
})
