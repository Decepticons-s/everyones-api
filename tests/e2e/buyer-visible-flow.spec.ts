import { expect, test } from '@playwright/test'

test('buyer console is visible and keeps secrets out of browser UI', async ({ page }) => {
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
  await expect(quickstartRegion.getByText(/Non-streaming chat completions/i)).toBeVisible()
  await expect(quickstartRegion.getByText(/not saved by this page/i)).toBeVisible()

  const usageBillingRegion = page.getByRole('region', { name: 'Usage, quota, and billing' })
  await expect(usageBillingRegion.getByText(/need browser-safe buyer read APIs/i)).toBeVisible()
  await expect(usageBillingRegion.getByText(/does not fabricate metered request totals/i)).toBeVisible()
  await expect(usageBillingRegion.getByText('Available today')).toBeVisible()
  await expect(usageBillingRegion.getByText('Missing buyer APIs')).toBeVisible()
  await expect(usageBillingRegion.getByText(/usage summary, quota remaining, wallet balance, billing ledger, and top-up history/i)).toBeVisible()
  await expect(usageBillingRegion.getByText('Next action')).toBeVisible()

  const bootstrapRegion = page.getByRole('region', { name: 'Dev/MVP API key bootstrap' })
  await expect(bootstrapRegion.getByText(/local development and MVP demos only/i)).toBeVisible()
  await expect(bootstrapRegion.getByText(/not production key management/i)).toBeVisible()
  await expect(bootstrapRegion.getByRole('button', { name: 'Bootstrap dev test key' })).toBeVisible()

  await expect(page.getByLabel('Buyer API key')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load models' })).toBeVisible()
  await expect(page.getByLabel('Model', { exact: true })).toBeDisabled()
  await expect(page.getByLabel('Prompt')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send non-streaming request' })).toBeVisible()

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

test('buyer console renders model loading errors clearly', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByRole('button', { name: 'Load models' }).click()

  await expect(page.locator('.error-box[role="alert"]')).toContainText('Enter an API key before loading models.')
})

test('buyer console redacts sensitive fields from mocked error responses', async ({ page }) => {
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
          stack: 'Error: leaked stack trace'
        },
        Authorization: 'Bearer sk-sensitive-token',
        token: 'sk-sensitive-token',
        url: 'http://localhost:8080/internal/models'
      })
    })
  })

  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load models' }).click()

  const alert = page.locator('.error-box[role="alert"]')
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

test('buyer console shows guidance when dev bootstrap has no token', async ({ page }) => {
  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await expect(page.getByLabel('Dev bootstrap token')).toBeVisible()
  await page.getByRole('button', { name: 'Bootstrap dev test key' }).click()

  await expect(page.locator('.error-box[role="alert"]')).toContainText('Dev key bootstrap needs the local DEV_BUYER_BOOTSTRAP_TOKEN')
})

test('buyer console shows guidance when dev bootstrap is disabled', async ({ page }) => {
  await page.route('/api/auth/dev-buyer-bootstrap', async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'not_found' })
    })
  })

  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByLabel('Dev bootstrap token').fill('local-dev-token')
  await page.getByRole('button', { name: 'Bootstrap dev test key' }).click()

  await expect(page.locator('.error-box[role="alert"]')).toContainText('Dev key bootstrap is not enabled for this environment')
})

test('buyer console redacts sensitive fields from malformed successful model responses', async ({ page }) => {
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
          stack: 'Error: leaked success stack trace'
        },
        data: null,
        Authorization: 'Bearer sk-malformed-token',
        token: 'sk-malformed-token',
        credentials: 'secret-credentials'
      })
    })
  })

  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load models' }).click()

  const alert = page.locator('.error-box[role="alert"]')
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

test('buyer console can bootstrap a dev key into page state', async ({ page }) => {
  await page.route('/api/auth/dev-buyer-bootstrap', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ buyerApiKey: 'dev-browser-session-key', model: 'test-model' })
    })
  })

  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByLabel('Dev bootstrap token').fill('local-dev-token')
  await page.getByRole('button', { name: 'Bootstrap dev test key' }).click()

  await expect(page.getByRole('status')).toContainText('Dev/MVP test key loaded into this page only')
  await expect(page.getByLabel('Buyer API key')).toHaveValue('dev-browser-session-key')
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('test-model')
})

test('buyer console can load models and render chat responses', async ({ page }) => {
  await page.route('/api/v1/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        object: 'list',
        data: [{ id: 'test-model', object: 'model', created: 0, owned_by: 'everyones-api' }]
      })
    })
  })

  await page.route('/api/v1/chat/completions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'chatcmpl_test',
        object: 'chat.completion',
        choices: [{ message: { role: 'assistant', content: 'Hello from the gateway.' } }]
      })
    })
  })

  await page.goto('/api/auth/dev-session?roles=buyer')
  await page.goto('/buyer')

  await page.getByLabel('Buyer API key').fill('test-browser-session-key')
  await page.getByRole('button', { name: 'Load models' }).click()
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('test-model')

  await page.getByLabel('Prompt').fill('Say hello')
  await page.getByRole('button', { name: 'Send non-streaming request' }).click()

  await expect(page.getByRole('region', { name: 'Chat completion response' })).toContainText('Hello from the gateway.')
  await expect(page.getByRole('region', { name: 'Chat completion response' })).toContainText('chatcmpl_test')
})
