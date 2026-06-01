import { expect, test, type Page } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const emptySuccess = Object.freeze({ success: true, data: [] })
const walletSuccess = Object.freeze({ success: true, data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'plus' }) })
const transactionsSuccess = Object.freeze({ success: true, data: Object.freeze({ transactions: [], spentLast7dUsdCents: 0 }) })
const supplierEarningsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ payableBalanceUsdCents: 0, earnedLast7dUsdCents: 0, platformFeeLast7dUsdCents: 0, hostedSessionsLast7d: 0, activeAccountCount: 0 }),
})

type BuyerApiKeyFixture = Readonly<{
  id: string
  buyerUserId: string
  keyPrefix: string
  name: string | null
  status: 'active' | 'revoked' | 'disabled'
  selectedTier: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}>

const existingKey: BuyerApiKeyFixture = Object.freeze({
  id: '70000000-0000-4000-8000-000000000701',
  buyerUserId: BUYER_USER_ID,
  keyPrefix: 'eak_existing',
  name: 'Production app',
  status: 'active',
  selectedTier: 'plus',
  createdAt: '2026-05-20T10:00:00.000Z',
  lastUsedAt: '2026-05-20T12:00:00.000Z',
  revokedAt: null,
})

function getNameFromRequestBody(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !('name' in value) || typeof value.name !== 'string') {
    throw new Error('Expected name in POST body')
  }

  return value.name
}

async function routeDashboardShellApis(page: Page): Promise<void> {
  await page.route('/api/suppliers/accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.freeze({ accounts: [] })) })
  })
  await page.route('/api/suppliers/earnings', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierEarningsSuccess) })
  })
  await page.route('/api/suppliers/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySuccess) })
  })
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })
  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySuccess) })
  })
  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptySuccess) })
  })
  await page.route('/api/buyer/transactions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transactionsSuccess) })
  })
}

test('buyer API console can generate, copy, and delete self-service API keys', async ({ page }) => {
  await routeDashboardShellApis(page)

  let keys: BuyerApiKeyFixture[] = [existingKey]
  let postedNames: readonly string[] = []
  let deletedKeyIds: readonly string[] = []

  await page.route('/api/buyer/api-keys', async (route) => {
    if (route.request().method() === 'DELETE') {
      const body = route.request().postDataJSON()
      if (typeof body !== 'object' || body === null || Array.isArray(body) || !('keyId' in body) || typeof body.keyId !== 'string') {
        throw new Error('Expected keyId in delete body')
      }

      deletedKeyIds = Object.freeze([...deletedKeyIds, body.keyId])
      keys = keys.filter((key) => key.id !== body.keyId)
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { deleted: true } }) })
      return
    }

    if (route.request().method() === 'POST') {
      const name = getNameFromRequestBody(route.request().postDataJSON())
      postedNames = Object.freeze([...postedNames, name])
      const createdKey = Object.freeze({
        ...existingKey,
        id: '70000000-0000-4000-8000-000000000702',
        keyPrefix: 'eak_generat',
        name,
        createdAt: '2026-05-21T10:00:00.000Z',
        lastUsedAt: null,
      })
      keys = [createdKey, ...keys]
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { key: createdKey, plaintextKey: 'eak_generatedPlaintextKeyForBuyer' } }),
      })
      return
    }

    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { keys } }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
  await expect(page.getByText('Dev / MVP test key')).not.toBeVisible()
  await expect(page.getByLabel('Bootstrap token')).not.toBeVisible()

  const region = page.getByRole('region', { name: 'API keys' })
  await expect(region.getByRole('heading', { name: 'API keys' })).toBeVisible()
  await expect(region.getByText('Base URL', { exact: true })).toBeVisible()
  await expect(region.getByText(/\/api\/v1/)).toBeVisible()
  await expect(region.getByRole('button', { name: 'Copy base URL' })).toBeVisible()
  await expect(region.getByText('Production app')).toBeVisible()
  await expect(region.getByText('eak_existing')).toBeVisible()

  await region.getByLabel('Key name').fill('Server integration')
  await region.getByRole('button', { name: 'Generate key' }).click()

  await expect.poll(() => postedNames).toEqual(['Server integration'])
  await expect(region.getByText('Save this key and base URL now')).toBeVisible()
  await expect(region.getByText('eak_generatedPlaintextKeyForBuyer', { exact: true })).toBeVisible()
  const envSnippet = region.locator('pre').filter({ hasText: 'OPENAI_BASE_URL=' })
  await expect(envSnippet).toContainText('OPENAI_BASE_URL=')
  await expect(envSnippet).toContainText('OPENAI_API_KEY=eak_generatedPlaintextKeyForBuyer')
  await expect(envSnippet).toContainText('ANTHROPIC_BASE_URL=')
  await expect(envSnippet).toContainText('ANTHROPIC_API_KEY=eak_generatedPlaintextKeyForBuyer')
  const codexConfigSnippet = region.locator('pre').filter({ hasText: '[model_providers.everyones]' })
  await expect(codexConfigSnippet).toContainText('model = "gpt-5.5"')
  await expect(codexConfigSnippet).toContainText('model_provider = "everyones"')
  await expect(codexConfigSnippet).toContainText('base_url = "')
  await expect(codexConfigSnippet).toContainText('env_key = "OPENAI_API_KEY"')
  await expect(region.getByRole('button', { name: 'Copy key' })).toBeVisible()
  await expect(region.getByRole('button', { name: 'Copy client environment' })).toBeVisible()
  await expect(region.getByRole('button', { name: 'Copy Codex config' })).toBeVisible()
  await expect(region.getByText('Server integration')).toBeVisible()

  page.once('dialog', (dialog) => {
    void dialog.accept()
  })
  await region.getByRole('row', { name: /Production app/ }).getByRole('button', { name: 'Delete' }).click()

  await expect.poll(() => deletedKeyIds).toEqual([existingKey.id])
  await expect(region.getByRole('row', { name: /Production app/ })).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('keyHash')
})

test('buyer API console shows a safe error when key deletion returns malformed success', async ({ page }) => {
  await routeDashboardShellApis(page)

  await page.route('/api/buyer/api-keys', async (route) => {
    if (route.request().method() === 'DELETE') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { deleted: false } }) })
      return
    }

    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { keys: [existingKey] } }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
  await expect(page.getByText('Dev / MVP test key')).not.toBeVisible()
  await expect(page.getByLabel('Bootstrap token')).not.toBeVisible()

  const region = page.getByRole('region', { name: 'API keys' })
  const row = region.getByRole('row', { name: /Production app/ })
  page.once('dialog', (dialog) => {
    void dialog.accept()
  })
  await row.getByRole('button', { name: 'Delete' }).click()

  await expect(region.getByRole('alert')).toContainText('Could not delete API key.')
  await expect(row).toContainText('active')
})

test('buyer API console shows a safe error when key generation fails', async ({ page }) => {
  await routeDashboardShellApis(page)

  await page.route('/api/buyer/api-keys', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, data: null, error: 'database password leaked in driver error' }),
      })
      return
    }

    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { keys: [existingKey] } }) })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
  await expect(page.getByText('Dev / MVP test key')).not.toBeVisible()
  await expect(page.getByLabel('Bootstrap token')).not.toBeVisible()

  const region = page.getByRole('region', { name: 'API keys' })
  await region.getByLabel('Key name').fill('Server integration')
  await region.getByRole('button', { name: 'Generate key' }).click()

  await expect(region.getByRole('alert')).toContainText('Could not create API key.')
  await expect(page.locator('body')).not.toContainText('database password leaked')
})
