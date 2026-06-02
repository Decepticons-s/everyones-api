import { expect, type Page, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'
const SUPPLIER_USER_ID = '10000000-0000-4000-8000-000000000921'
const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000111'

const DISALLOWED_PUBLIC_STATUS_PATTERNS: ReadonlyArray<RegExp> = [
  /requestId|request[_-]?id/i,
  /dependencies|database|redis|supplierConnector|sidecar/i,
  /mock_fallback_allowed|sidecar_configured|diagnostics/i,
  /secret|token|credential/i,
  /postgres:\/\/|redis:\/\//i,
]

const DISALLOWED_WORKSPACE_TEXT_PATTERNS: ReadonlyArray<RegExp> = [
  /sk-[a-z0-9]{8,}/i,
  /bearer\s+[a-z0-9._-]+/i,
  /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/,
  /\bsecrets?\b/i,
  /\btokens?\b/i,
  /kms:\/\//i,
  /https?:\/\//i,
  /\bcliproxy\b/i,
  /\bconnector[_-]?refs?\b/i,
  /\bcredentials?[_-]?(refs?|ids?|keys?)\b/i,
  /\bCREDENTIALS?[_A-Z0-9]*\b/,
]

const SAFE_WORKSPACE_COPY_ALLOWLIST: ReadonlyArray<string> = [
  'Tokens',
  'TOKENS',
  'ADMIN TRIGGER TOKEN',
]

const buyerWalletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const buyerPoolsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
  ]),
})

const buyerSessionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
  ]),
})

const buyerTransactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 42, transactions: Object.freeze([]) }),
})

const supplierEarningsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({
    payableBalanceUsdCents: 2468,
    earnedLast7dUsdCents: 2100,
    platformFeeLast7dUsdCents: 900,
    hostedSessionsLast7d: 2,
    activeAccountCount: 1,
  }),
})

const supplierSessionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze([
    Object.freeze({ id: '90000000-0000-4000-8000-000000000921', status: 'complete', buyer: 'Mira Sato', tokens: 3300, earnedUsdCents: 12, durationSeconds: 65 }),
  ]),
})

const supplierAccountsSuccess = Object.freeze({
  accounts: Object.freeze([]),
})

async function mockDashboardReads(page: Page): Promise<void> {
  await page.route('**/api/buyer/wallet*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerWalletSuccess) })
  })
  await page.route('**/api/buyer/pools*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerPoolsSuccess) })
  })
  await page.route('**/api/buyer/sessions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerSessionsSuccess) })
  })
  await page.route('**/api/buyer/transactions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buyerTransactionsSuccess) })
  })
  await page.route('**/api/suppliers/accounts*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierAccountsSuccess) })
  })
  await page.route('**/api/suppliers/earnings*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierEarningsSuccess) })
  })
  await page.route('**/api/suppliers/sessions*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSessionsSuccess) })
  })
}

function expectNoPublicStatusPayloadInternals(body: unknown): void {
  expect(body).toEqual(expect.any(Object))

  const serializedBody = JSON.stringify(body)
  for (const disallowedPattern of DISALLOWED_PUBLIC_STATUS_PATTERNS) {
    expect(serializedBody).not.toMatch(disallowedPattern)
  }
}

async function expectNoWorkspaceTextLeaks(page: Page): Promise<void> {
  const bodyText = await page.locator('body').innerText()
  const normalizedBodyText = SAFE_WORKSPACE_COPY_ALLOWLIST.reduce((accumulator, safeCopy) => {
    return accumulator.replaceAll(safeCopy, '')
  }, bodyText)

  for (const disallowedPattern of DISALLOWED_WORKSPACE_TEXT_PATTERNS) {
    expect(normalizedBodyText).not.toMatch(disallowedPattern)
  }
}

test('unauthenticated users are redirected from protected workspace routes', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)

  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)
})

test('buyer and supplier roles can access dashboard but not admin', async ({ page }) => {
  await mockDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  await expectNoWorkspaceTextLeaks(page)

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/forbidden/)

  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  await expectNoWorkspaceTextLeaks(page)

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/forbidden/)
})

test('one account with buyer and supplier roles can switch both dashboard workspaces', async ({ page }) => {
  await mockDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer,supplier&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')

  await expect(page.getByRole('button', { name: 'Seller' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Buyer' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Seller workspace' })).toBeVisible()

  await page.getByRole('button', { name: 'Buyer' }).click()
  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Console' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wallet' })).toBeVisible()

  await page.getByRole('button', { name: 'Seller' }).click()
  await expect(page.getByRole('heading', { name: 'Seller workspace' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'My accounts' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Earnings' })).toBeVisible()

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/forbidden/)
})

test('admin can access dashboard and admin workspaces', async ({ page }) => {
  await mockDashboardReads(page)
  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)

  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  await expectNoWorkspaceTextLeaks(page)

  await page.goto('/admin')
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible()
  await expectNoWorkspaceTextLeaks(page)
})

test('buyer sidebar routes open focused dashboard views', async ({ page }) => {
  await mockDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).toBeVisible()

  await page.getByRole('button', { name: 'Browse' }).click()
  await expect(page.getByRole('heading', { name: 'Browse pools' })).toBeVisible()
  await expect(page.getByText('Plus pool')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent sessions' })).not.toBeVisible()

  await page.getByRole('button', { name: 'My logs' }).click()
  await expect(page.getByRole('heading', { name: 'My logs' })).toBeVisible()
  await expect(page.getByText('Pro pool')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Available accounts' })).not.toBeVisible()
})

test('seller sidebar routes open focused dashboard views', async ({ page }) => {
  await mockDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=supplier&userId=${SUPPLIER_USER_ID}`)
  await page.goto('/dashboard')

  await expect(page.getByRole('heading', { name: 'Seller workspace' })).toBeVisible()

  await page.getByRole('button', { name: 'My accounts' }).click()
  await expect(page.getByRole('heading', { name: 'Your accounts' })).toBeVisible()
  await expect(page.getByText('No accounts connected yet')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent sessions' })).not.toBeVisible()

  await page.getByRole('button', { name: 'Logs' }).click()
  await expect(page.getByRole('heading', { name: 'Hosted sessions' })).toBeVisible()
  await expect(page.getByText('Mira Sato')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your accounts' })).not.toBeVisible()

  await page.getByRole('button', { name: 'Earnings' }).click()
  await expect(page.getByRole('heading', { name: 'Earnings' })).toBeVisible()
  await expect(page.getByText('Earned · 7d')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Hosted sessions' })).not.toBeVisible()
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
  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.route('**/api/health*', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'error', requestId: 'request_123' })
    })
  })
  await page.route('**/api/ready*', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'not_ready', databaseUrl: 'postgres://hidden', diagnostics: 'hidden' })
    })
  })

  await page.goto('/dashboard')

  await expect(page.getByText('HTTP 500')).toBeVisible()
  await expect(page.getByText('HTTP 503')).toBeVisible()
  await expect(page.getByText('Probe did not return an OK response.')).toHaveCount(2)

  const visibleText = await page.locator('main').innerText()
  expect(visibleText).not.toMatch(/postgres:\/\//i)
  expect(visibleText).not.toMatch(/diagnostics/i)
})
