import { expect, type Page, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const poolsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ tier: 'plus', label: 'Plus pool', inputUsdCentsPer1k: 1, outputUsdCentsPer1k: 3, availableAccountCount: 2, status: 'active' }),
  ],
})

const sessionsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ id: '90000000-0000-4000-8000-000000000701', status: 'complete', account: 'Pro pool', tokens: 3210, costUsdCents: 17, durationSeconds: 65 }),
  ],
})

const transactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 42, transactions: [] }),
})

const apiKeysSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ keys: [] }),
})

async function mockBuyerDashboardReads(page: Page): Promise<void> {
  await page.route('/api/buyer/wallet', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletSuccess) })
  })

  await page.route('/api/buyer/pools', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(poolsSuccess) })
  })

  await page.route('/api/buyer/sessions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionsSuccess) })
  })

  await page.route('/api/buyer/transactions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transactionsSuccess) })
  })

  await page.route('/api/buyer/api-keys', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiKeysSuccess) })
  })
}

test('buyer Quick start opens the API console from the dashboard', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()

  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).toBeVisible()
  await page.getByRole('button', { name: 'Quick start' }).click()

  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
  await expect(page.getByText('Generate production keys and test the gateway with a buyer key.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'API keys' })).toBeVisible()
  await expect(page.getByText('Dev / MVP test key')).not.toBeVisible()
  await expect(page.getByLabel('Bootstrap token')).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'Credentials' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Chat completion' })).toBeVisible()
  await expect(page.getByText('/api/v1/chat/completions')).toBeVisible()
})

test('buyer Settings stays separate from API key management', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()

  await expect(page.getByRole('heading', { name: 'Account settings' })).toBeVisible()
  await expect(page.getByText('API keys live in API Console.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'API keys' })).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'What are you launching today?' })).not.toBeVisible()
})

test('buyer API console can clear an in-memory buyer API key', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [Object.freeze({ id: 'test-model' })] }),
    })
  })

  await page.route('/api/v1/chat/completions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [Object.freeze({ message: Object.freeze({ role: 'assistant', content: 'Sensitive response text.' }) })] }),
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.getByLabel('Selected model')).toHaveValue('test-model')
  await page.getByLabel('Prompt').fill('Sensitive prompt text')
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Sensitive response text.', { exact: true }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Clear key' }).click()

  await expect(page.getByLabel('Buyer API key')).toHaveValue('')
  await expect(page.getByLabel('Selected model')).toBeDisabled()
  await expect(page.getByLabel('Prompt')).toHaveValue('')
  await expect(page.locator('body')).not.toContainText('test-browser-session-key')
  await expect(page.locator('body')).not.toContainText('Sensitive prompt text')
  await expect(page.locator('body')).not.toContainText('Sensitive response text.')
})

test('buyer API console clears the pasted key only after real inactivity', async ({ page }) => {
  await page.clock.install()
  await mockBuyerDashboardReads(page)

  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [Object.freeze({ id: 'test-model' })] }),
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.getByLabel('Selected model')).toHaveValue('test-model')

  await page.clock.fastForward(4 * 60 * 1000)
  await page.getByLabel('Prompt').fill('Still actively editing')
  await page.clock.fastForward(4 * 60 * 1000)
  await expect(page.getByLabel('Buyer API key')).toHaveValue('test-browser-session-key')

  await page.clock.fastForward(2 * 60 * 1000)
  await expect(page.getByLabel('Buyer API key')).toHaveValue('')
  await expect(page.getByLabel('Selected model')).toBeDisabled()
  await expect(page.getByLabel('Prompt')).toHaveValue('')
})

test('buyer API console keeps the pasted key while managing formal keys', async ({ page }) => {
  await page.clock.install()
  await mockBuyerDashboardReads(page)

  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [Object.freeze({ id: 'test-model' })] }),
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.getByLabel('Selected model')).toHaveValue('test-model')

  await page.clock.fastForward(4 * 60 * 1000)
  await page.getByLabel('Key name').fill('Production integration')
  await page.clock.fastForward(4 * 60 * 1000)
  await expect(page.getByLabel('Buyer API key')).toHaveValue('test-browser-session-key')

  await page.clock.fastForward(2 * 60 * 1000)
  await expect(page.getByLabel('Buyer API key')).toHaveValue('')
})

test('buyer API console redacts sensitive fields from successful chat raw JSON', async ({ page }) => {
  await mockBuyerDashboardReads(page)

  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [Object.freeze({ id: 'test-model' })] }),
    })
  })

  await page.route('/api/v1/chat/completions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'chatcmpl_test',
        object: 'chat.completion',
        model: 'test-model',
        choices: [Object.freeze({ message: Object.freeze({ role: 'assistant', content: 'Hello from the gateway.' }) })],
        usage: Object.freeze({ prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 }),
        requestId: 'req_sensitive_789',
        diagnostic: 'supplier failed with Authorization: Bearer sk-sensitive-token',
        upstreamUrl: 'http://localhost:8080/internal/chat',
        credentialRef: 'kms://supplier-secret',
      }),
    })
  })

  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.getByLabel('Selected model')).toHaveValue('test-model')

  await page.getByLabel('Prompt').fill('Say hello')
  await page.getByRole('button', { name: 'Send request' }).click()

  await expect(page.getByText('Hello from the gateway.', { exact: true }).first()).toBeVisible()

  const rawJson = page.locator('pre').last()
  await expect(rawJson).toContainText('chatcmpl_test')
  await expect(rawJson).toContainText('test-model')
  await expect(rawJson).toContainText('Hello from the gateway.')
  await expect(rawJson).not.toContainText('req_sensitive_789')
  await expect(rawJson).not.toContainText('Authorization')
  await expect(rawJson).not.toContainText('sk-sensitive-token')
  await expect(rawJson).not.toContainText('localhost:8080')
  await expect(rawJson).not.toContainText('kms://supplier-secret')
})
