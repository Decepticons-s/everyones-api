import { expect, test } from '@playwright/test'

test('unauthenticated users are redirected from protected shell routes', async ({ page }) => {
  await page.goto('/buyer')
  await expect(page).toHaveURL(/\/login/)
})

test('buyer can access buyer shell but not admin shell', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')
  await expect(page.getByRole('heading', { name: 'Buyer workspace' })).toBeVisible()

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/forbidden/)
})

test('supplier can access supplier shell', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=supplier')
  await page.goto('/supplier')
  await expect(page.getByRole('heading', { name: 'Supplier workspace' })).toBeVisible()
})

test('admin can access all role shells', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=admin')

  await page.goto('/buyer')
  await expect(page.getByRole('heading', { name: 'Buyer workspace' })).toBeVisible()

  await page.goto('/supplier')
  await expect(page.getByRole('heading', { name: 'Supplier workspace' })).toBeVisible()

  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin workspace' })).toBeVisible()
})
