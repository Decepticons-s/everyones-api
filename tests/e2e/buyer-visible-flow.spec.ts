import { expect, test } from '@playwright/test'

test('buyer quickstart is visible and keeps secrets out of browser UI', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await expect(page.getByRole('heading', { name: 'Buyer workspace' })).toBeVisible()

  const quickstartRegion = page.getByRole('region', {
    name: 'OpenAI-compatible gateway quickstart'
  })

  await expect(
    quickstartRegion.getByRole('heading', { name: 'OpenAI-compatible gateway' })
  ).toBeVisible()
  await expect(quickstartRegion.getByText('/api/v1/chat/completions', { exact: true })).toBeVisible()
  await expect(quickstartRegion.getByText('/api/v1/models', { exact: true })).toBeVisible()
  await expect(
    quickstartRegion.getByText('Authorization: Bearer YOUR_API_KEY', { exact: true })
  ).toBeVisible()
  await expect(quickstartRegion.getByText('Non-streaming', { exact: true })).toBeVisible()
  await expect(quickstartRegion.getByText('Streaming', { exact: true })).toBeVisible()

  await expect(quickstartRegion.getByText(/API key is required/i)).toBeVisible()
  await expect(quickstartRegion.getByText(/do not paste real secrets in the browser/i)).toBeVisible()

  const visibleText = await page.locator('main').innerText()
  const visibleTextWithoutPlaceholder = visibleText.replace(
    'Authorization: Bearer YOUR_API_KEY',
    ''
  )

  const forbiddenPatterns = [
    /sk-[a-z0-9_-]{8,}/i,
    /Authorization\s*:\s*Bearer\s+\S+/i,
    /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
    /process\.env/i,
    /CLIPROXY/i,
    /SIDECAR/i,
    /connector/i,
    /credential/i,
    /kms:\/\//i,
    /(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?/i
  ]

  for (const forbiddenPattern of forbiddenPatterns) {
    expect(visibleTextWithoutPlaceholder).not.toMatch(forbiddenPattern)
  }
})
