import { expect, type Page, test } from '@playwright/test'

const BUYER_USER_ID = '10000000-0000-4000-8000-000000000777'
const BUYER_API_KEY_ID = '70000000-0000-4000-8000-000000000777'
const PLAINTEXT_KEY = 'test-browser-session-key'

const walletSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ balanceUsdCents: 12345, selectedTier: 'pro' }),
})

const poolsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({ tier: 'pro', label: 'Pro pool', inputUsdCentsPer1k: 2, outputUsdCentsPer1k: 6, availableAccountCount: 1, status: 'active' }),
  ],
})

const sessionsSuccess = Object.freeze({
  success: true,
  data: [],
})

const transactionsSuccess = Object.freeze({
  success: true,
  data: Object.freeze({ spentLast7dUsdCents: 0, transactions: [] }),
})

function createBuyerApiKey(name: string | null) {
  return Object.freeze({
    id: BUYER_API_KEY_ID,
    buyerUserId: BUYER_USER_ID,
    keyPrefix: 'eak_testBr',
    name,
    status: 'active',
    selectedTier: 'pro',
    createdAt: '2026-05-30T00:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
  })
}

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
    const request = route.request()
    if (request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { keys: [] } }) })
      return
    }

    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { name?: unknown }
      const name = typeof body.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : null
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { key: createBuyerApiKey(name), plaintextKey: PLAINTEXT_KEY } }),
      })
      return
    }

    if (request.method() === 'DELETE') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { deleted: true } }) })
      return
    }

    await route.fallback()
  })
}

async function openBuyerConsole(page: Page): Promise<void> {
  await page.goto(`/api/auth/dev-session?roles=buyer&userId=${BUYER_USER_ID}`)
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Buyer' }).click()
  await page.getByRole('button', { name: 'Console' }).click()
  await expect(page.getByRole('heading', { name: 'API console' })).toBeVisible()
}

async function generateConsoleKey(page: Page): Promise<void> {
  await page.getByLabel('Key name').fill('Browser session key')
  await page.getByRole('button', { name: 'Generate key' }).click()
}

test('buyer console is visible and keeps secrets out of browser UI', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await openBuyerConsole(page)

  await expect(page.getByRole('region', { name: 'API keys' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Buyer pool selector' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Model' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Chat completion' })).toBeVisible()
  await expect(page.getByText('/api/v1/chat/completions', { exact: true })).toBeVisible()
  await expect(page.getByText('/api/v1/models', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'API keys' }).getByText('Base URL', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'API keys' }).getByText(/\/api\/v1/)).toBeVisible()
  await expect(page.getByText('Authorization: Bearer KEY', { exact: true })).toBeVisible()
  await expect(page.getByText(/Non-streaming chat completions/i)).toBeVisible()
  await expect(page.getByText(/newest generated key is loaded here automatically/i)).toBeVisible()
  await expect(page.getByText('Dev / MVP test key')).not.toBeVisible()
  await expect(page.getByText('Bootstrap dev test key')).not.toBeVisible()

  const visibleText = await page.locator('.app-content').innerText()
  const currentOrigin = await page.evaluate(() => window.location.origin)
  const visibleTextWithoutPlaceholders = visibleText
    .replace('Authorization: Bearer KEY', '')
    .replaceAll(`${currentOrigin}/api/v1`, '')

  const forbiddenPatterns = [
    /sk-[a-z0-9_-]{8,}/i,
    /Authorization\s*:\s*Bearer\s+\S+/i,
    /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
    /process\.env/i,
    /CLIPROXY/i,
    /SIDECAR/i,
    /connector/i,
    /kms:\/\//i,
    /(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?/i,
  ]

  for (const forbiddenPattern of forbiddenPatterns) {
    expect(visibleTextWithoutPlaceholders).not.toMatch(forbiddenPattern)
  }
})

test('buyer console guides users to create a key before sending requests', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await openBuyerConsole(page)

  await expect(page.getByRole('button', { name: 'Refresh models' })).toBeDisabled()
  await page.getByRole('button', { name: 'Send request' }).click()

  await expect(page.getByRole('alert').filter({ hasText: 'Create an API key before sending a message.' })).toContainText(
    'Create an API key before sending a message.',
  )
})

test('buyer console redacts sensitive fields from mocked model errors', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          message: 'Model service is temporarily unavailable.',
          type: 'gateway_error',
          code: 'supplier_unavailable',
          requestId: 'req_sensitive_123',
          diagnostic: 'sidecar failed with Authorization: Bearer sk-sensitive-token',
          upstreamUrl: 'http://localhost:8080/internal/models',
          stack: 'Error: leaked stack trace',
        },
        Authorization: 'Bearer sk-sensitive-token',
        token: 'sk-sensitive-token',
        url: 'http://localhost:8080/internal/models',
      }),
    })
  })

  await openBuyerConsole(page)
  await generateConsoleKey(page)

  const alert = page.getByRole('alert').filter({ hasText: 'Could not load models.' })
  await expect(alert).toContainText('Could not load models. HTTP 500 Internal Server Error.')
  await expect(alert).toContainText('Model service is temporarily unavailable.')
  await expect(alert).toContainText('gateway_error')
  await expect(alert).toContainText('supplier_unavailable')
  await expect(alert).not.toContainText('req_sensitive_123')
  await expect(alert).not.toContainText('Authorization')
  await expect(alert).not.toContainText('sk-sensitive-token')
  await expect(alert).not.toContainText('localhost:8080')
  await expect(alert).not.toContainText('leaked stack trace')
})

test('buyer console redacts sensitive fields from malformed successful model responses', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          message: 'Model list was malformed.',
          code: 'invalid_model_list',
          requestId: 'req_sensitive_456',
          diagnostic: 'unexpected upstream payload with Authorization: Bearer sk-malformed-token',
          upstreamUrl: 'http://localhost:8080/internal/models',
          stack: 'Error: leaked success stack trace',
        },
        data: null,
        Authorization: 'Bearer sk-malformed-token',
        token: 'sk-malformed-token',
        credentials: 'secret-credentials',
      }),
    })
  })

  await openBuyerConsole(page)
  await generateConsoleKey(page)

  const alert = page.getByRole('alert').filter({ hasText: 'Models response did not include a model list.' })
  await expect(alert).toContainText('Models response did not include a model list.')
  await expect(alert).toContainText('Model list was malformed.')
  await expect(alert).toContainText('invalid_model_list')
  await expect(alert).not.toContainText('req_sensitive_456')
  await expect(alert).not.toContainText('Authorization')
  await expect(alert).not.toContainText('sk-malformed-token')
  await expect(alert).not.toContainText('localhost:8080')
  await expect(alert).not.toContainText('leaked success stack trace')
  await expect(alert).not.toContainText('secret-credentials')
})

test('buyer console can generate a key, load models, and render chat responses', async ({ page }) => {
  await mockBuyerDashboardReads(page)
  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        object: 'list',
        data: [{ id: 'test-model', object: 'model', created: 0, owned_by: 'everyones-api' }],
      }),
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
        choices: [{ message: { role: 'assistant', content: 'Hello from the gateway.' } }],
      }),
    })
  })

  await openBuyerConsole(page)
  await generateConsoleKey(page)

  await expect(page.getByText(PLAINTEXT_KEY, { exact: true })).toBeVisible()
  const envSnippet = page.locator('pre').filter({ hasText: 'OPENAI_BASE_URL=' })
  await expect(envSnippet).toContainText('OPENAI_BASE_URL=')
  await expect(envSnippet).toContainText(`OPENAI_API_KEY=${PLAINTEXT_KEY}`)
  await expect(envSnippet).toContainText('ANTHROPIC_BASE_URL=')
  await expect(envSnippet).toContainText(`ANTHROPIC_API_KEY=${PLAINTEXT_KEY}`)
  const codexConfigSnippet = page.locator('pre').filter({ hasText: '[model_providers.everyones]' })
  await expect(codexConfigSnippet).toContainText('model = "gpt-5.5"')
  await expect(codexConfigSnippet).toContainText('model_provider = "everyones"')
  await expect(codexConfigSnippet).toContainText('env_key = "OPENAI_API_KEY"')
  await expect(page.getByRole('button', { name: 'Copy Codex config' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy client environment' })).toBeVisible()
  await expect(page.getByLabel('Selected model')).toHaveValue('test-model')

  await page.getByLabel('Prompt').fill('Say hello')
  await page.getByRole('button', { name: 'Send request' }).click()

  await expect(page.getByText('Hello from the gateway.', { exact: true }).first()).toBeVisible()
  await expect(page.locator('pre').last()).toContainText('chatcmpl_test')
})
