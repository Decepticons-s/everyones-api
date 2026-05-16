import { expect, test } from '@playwright/test'

const DISALLOWED_TEXT_PATTERNS: ReadonlyArray<RegExp> = [
  /sk-[a-z0-9]{8,}/i,
  /bearer\s+[a-z0-9._-]+/i,
  /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/,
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
  'Authorization: Bearer YOUR_API_KEY',
  'Buyer API key',
  'API key input stays in component state and is not saved by this page.',
  'No credentials required in this preview.',
  'No secrets are shown in this browser view.'
]

const SUPPLIER_MISSING_CONTRACT_COPY = Object.freeze({
  intro:
    'Live health and readiness are available below. Supplier setup, account status, recent work, model readiness, quota policy, earnings, withdrawals, and account settings need browser-safe supplier read APIs before this page can show real operational data.',
  operatorOnly:
    'Admin health refresh and completion reconcile endpoints exist for POST actions, not supplier overview reads.',
  missingApis:
    'Read-only supplier summaries for setup state, account health, recent work, model readiness, quota policy, earnings, withdrawals, payable balance, and account settings are not wired yet.',
  nextAction: 'Define browser-safe supplier read contracts before rendering supplier operational tables.'
})

async function expectNoLeaksOnPage(page: { locator: (selector: string) => { innerText: () => Promise<string> } }): Promise<void> {
  const bodyText = await page.locator('body').innerText()
  const normalizedBodyText = SAFE_COPY_ALLOWLIST.reduce((accumulator, safeCopy) => {
    return accumulator.replace(safeCopy, '')
  }, bodyText)

  for (const disallowedPattern of DISALLOWED_TEXT_PATTERNS) {
    expect(normalizedBodyText).not.toMatch(disallowedPattern)
  }
}

function expectNoPublicStatusPayloadInternals(body: unknown): void {
  expect(body).toEqual(expect.any(Object))
  expect(JSON.stringify(body)).not.toMatch(/requestId|request[_-]?id|dependencies|database|redis|supplierConnector|sidecar|mock_fallback_allowed|sidecar_configured|diagnostics|secret|token|credential|postgres:\/\/|redis:\/\//i)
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
  await expect(page.getByRole('heading', { name: 'Operational overview' })).toBeVisible()
  await expect(page.getByText(SUPPLIER_MISSING_CONTRACT_COPY.intro)).toBeVisible()
  await expect(page.getByText('Safe status endpoints')).toBeVisible()
  await expect(page.getByText('/api/health and /api/ready expose high-level status only.')).toBeVisible()
  await expect(page.getByText('Operator-only actions')).toBeVisible()
  await expect(page.getByText(SUPPLIER_MISSING_CONTRACT_COPY.operatorOnly)).toBeVisible()
  await expect(page.getByText('Missing supplier APIs')).toBeVisible()
  await expect(page.getByText(SUPPLIER_MISSING_CONTRACT_COPY.missingApis)).toBeVisible()
  await expect(page.getByText('Next action')).toBeVisible()
  await expect(page.getByText(SUPPLIER_MISSING_CONTRACT_COPY.nextAction)).toBeVisible()
  await expect(page.getByText('No secrets are shown in this browser view.')).toBeVisible()
  const liveServiceStatusRegion = page.getByRole('region', { name: 'Live service status' })
  await expect(liveServiceStatusRegion).toBeVisible()
  await expect(liveServiceStatusRegion.getByRole('heading', { name: 'Health' })).toBeVisible()
  await expect(liveServiceStatusRegion.getByRole('heading', { name: 'Readiness' })).toBeVisible()
  await expect(liveServiceStatusRegion.getByText('HTTP status')).toHaveCount(2)
  await expect(liveServiceStatusRegion.getByText('Latest checked')).toHaveCount(2)

  await expectNoLeaksOnPage(page)
})

test('public status APIs expose only safe high-level payloads', async ({ request }) => {
  const healthResponse = await request.get('/api/health', {
    headers: { 'x-request-id': 'request-123' }
  })
  const readinessResponse = await request.get('/api/ready')
  const healthBody = await healthResponse.json()
  const readinessBody = await readinessResponse.json()

  expect(healthResponse.status()).toBe(200)
  expect(healthResponse.headers()['x-request-id']).toBeUndefined()
  expect(healthBody).toEqual({ status: 'ok' })
  expectNoPublicStatusPayloadInternals(healthBody)

  expect([200, 503]).toContain(readinessResponse.status())
  expect(readinessBody).toEqual({ status: expect.stringMatching(/^(ready|degraded)$/) })
  expectNoPublicStatusPayloadInternals(readinessBody)
})

test('status probe cards show user-facing errors without readiness diagnostics', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=admin')
  await page.route('/api/health', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'error', requestId: 'request_123' })
    })
  })
  await page.route('/api/ready', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'not_ready', databaseUrl: 'postgres://hidden', diagnostics: 'hidden' })
    })
  })

  await page.goto('/admin')

  await expect(page.getByText('HTTP 500')).toBeVisible()
  await expect(page.getByText('HTTP 503')).toBeVisible()
  await expect(page.getByText('Service probe did not return an OK response.')).toHaveCount(2)
  await expect(page.getByText('Readiness details are intentionally summarized')).toBeVisible()

  const visibleText = await page.locator('main').innerText()
  expect(visibleText).not.toMatch(/postgres:\/\//i)
  expect(visibleText).not.toMatch(/diagnostics/i)
})

test('admin can access all role shells with safe visibility content', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=admin')

  await page.goto('/buyer')
  await expect(page.getByRole('heading', { name: 'Buyer workspace' })).toBeVisible()

  await page.goto('/supplier')
  await expect(page.getByRole('heading', { name: 'Supplier workspace' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Operational overview' })).toBeVisible()
  await expect(page.getByText('Missing supplier APIs')).toBeVisible()
  await expect(page.getByText(SUPPLIER_MISSING_CONTRACT_COPY.missingApis)).toBeVisible()

  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin workspace' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Operational overview' })).toBeVisible()
  await expect(page.getByText('Safe status endpoints')).toBeVisible()
  await expect(page.getByText('/api/health and /api/ready expose high-level status only.')).toBeVisible()
  await expect(page.getByText('Manual admin actions')).toBeVisible()
  await expect(page.getByText('Health refresh and completion reconcile endpoints exist for operator-triggered POST actions, not overview reads.')).toBeVisible()
  await expect(page.getByText('Missing overview APIs')).toBeVisible()
  await expect(page.getByText(/Read-only admin summaries for connectors, recent jobs, model readiness, usage, quota, billing, wallets, ledger entries, top-ups, and audits are not wired yet./)).toBeVisible()
  await expect(page.getByText('Next action')).toBeVisible()
  await expect(page.getByText('Define browser-safe admin read contracts before rendering operational tables.')).toBeVisible()
  await expect(page.getByText('No secrets are shown in this browser view.')).toBeVisible()
  const liveServiceStatusRegion = page.getByRole('region', { name: 'Live service status' })
  await expect(liveServiceStatusRegion).toBeVisible()
  await expect(liveServiceStatusRegion.getByRole('heading', { name: 'Health' })).toBeVisible()
  await expect(liveServiceStatusRegion.getByRole('heading', { name: 'Readiness' })).toBeVisible()
  await expect(liveServiceStatusRegion.getByText('HTTP status')).toHaveCount(2)
  await expect(liveServiceStatusRegion.getByText('Latest checked')).toHaveCount(2)

  await expectNoLeaksOnPage(page)
})
