import { expect, test } from '@playwright/test'

const DISALLOWED_TEXT_PATTERNS: ReadonlyArray<RegExp> = [
  /sk-[a-z0-9]{8,}/i,
  /bearer\s+[a-z0-9._-]+/i,
  /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/,
  /\bapi\s*keys?\b/i,
  /\bsecrets?\b/i,
  /\btokens?\b/i,
  /kms:\/\//i,
  /https?:\/\//i,
  /\bcliproxy\b/i,
  /\bsidecar\b/i,
  /\bconnector[_-]?refs?\b/i,
  /\bcredentials?[_-]?(refs?|ids?|keys?)\b/i,
  /\bCREDENTIALS?[_A-Z0-9]*\b/
]

const SAFE_COPY_ALLOWLIST: ReadonlyArray<string> = [
  'No credentials required in this preview.',
  'No secrets are shown in this browser view.'
]

async function expectNoLeaksOnPage(page: { locator: (selector: string) => { innerText: () => Promise<string> } }): Promise<void> {
  const bodyText = await page.locator('body').innerText()
  const normalizedBodyText = SAFE_COPY_ALLOWLIST.reduce((accumulator, safeCopy) => {
    return accumulator.replace(safeCopy, '')
  }, bodyText)

  for (const disallowedPattern of DISALLOWED_TEXT_PATTERNS) {
    expect(normalizedBodyText).not.toMatch(disallowedPattern)
  }
}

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

test('supplier can access supplier shell with safe visibility content', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=supplier')
  await page.goto('/supplier')

  await expect(page.getByRole('heading', { name: 'Supplier workspace' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'System visibility' })).toBeVisible()
  await expect(page.getByText('Connector status')).toBeVisible()
  await expect(page.getByText('Not configured')).toBeVisible()
  await expect(page.getByText('Last sync')).toBeVisible()
  await expect(page.getByText('Not run yet')).toBeVisible()
  await expect(page.getByText('Next action')).toBeVisible()
  await expect(page.getByText('Contact an operator to enable connector setup')).toBeVisible()
  await expect(page.getByText('No credentials required in this preview.')).toBeVisible()

  await expectNoLeaksOnPage(page)
})

test('admin can access all role shells with safe visibility content', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=admin')

  await page.goto('/buyer')
  await expect(page.getByRole('heading', { name: 'Buyer workspace' })).toBeVisible()

  await page.goto('/supplier')
  await expect(page.getByRole('heading', { name: 'Supplier workspace' })).toBeVisible()

  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin workspace' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'System visibility' })).toBeVisible()
  await expect(page.getByText('Supplier onboarding')).toBeVisible()
  await expect(page.getByText('No active connectors')).toBeVisible()
  await expect(page.getByText('Queue health')).toBeVisible()
  await expect(page.getByText('No recent jobs')).toBeVisible()
  await expect(page.getByText('Next action')).toBeVisible()
  await expect(page.getByText('Review the smoke gates runbook before production validation')).toBeVisible()
  await expect(page.getByText('No secrets are shown in this browser view.')).toBeVisible()

  await expectNoLeaksOnPage(page)
})
