import { expect, test } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000901'

const supplierAccountsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({
      id: '20000000-0000-4000-8000-000000000901',
      supplierUserId: '10000000-0000-4000-8000-000000000921',
      provider: 'openai',
      planTier: 'plus',
      accountLabel: 'Mira Plus',
      connectorType: 'cliproxy_sidecar',
      status: 'active',
      healthState: 'healthy',
      lastHealthCheckAt: '2026-05-20T10:00:00.000Z',
      lastTokenRefreshAt: '2026-05-20T09:59:00.000Z',
      cooldownUntil: null,
      failureCountRecent: 0,
      latencyEwmaMs: 123,
      createdAt: '2026-05-19T10:00:00.000Z',
      updatedAt: '2026-05-20T10:00:00.000Z',
      disabledAt: null,
    }),
    Object.freeze({
      id: '20000000-0000-4000-8000-000000000902',
      supplierUserId: '10000000-0000-4000-8000-000000000922',
      provider: 'anthropic',
      planTier: 'pro',
      accountLabel: 'Claude Pro Seat',
      connectorType: 'cliproxy_sidecar',
      status: 'cooldown',
      healthState: 'cooldown',
      lastHealthCheckAt: null,
      lastTokenRefreshAt: null,
      cooldownUntil: '2026-05-20T12:00:00.000Z',
      failureCountRecent: 2,
      latencyEwmaMs: null,
      createdAt: '2026-05-19T10:00:00.000Z',
      updatedAt: '2026-05-20T11:00:00.000Z',
      disabledAt: null,
    }),
  ],
})

test('admin page renders supplier account visibility from the real admin API', async ({ page }) => {
  let supplierAccountsRequestCount = 0
  await page.route('/api/admin/supplier-accounts', async (route) => {
    supplierAccountsRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierAccountsSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Supplier account visibility' })
  await expect(region.getByRole('heading', { name: 'Supplier account visibility' })).toBeVisible()
  await expect(region.getByText('Mira Plus')).toBeVisible()
  await expect(region.getByText('Claude Pro Seat')).toBeVisible()
  await expect(region.getByText('openai')).toBeVisible()
  await expect(region.getByText('anthropic')).toBeVisible()
  await expect(region.getByRole('cell', { name: 'plus', exact: true })).toBeVisible()
  await expect(region.getByRole('cell', { name: 'pro', exact: true })).toBeVisible()
  await expect(region.getByText('active / healthy')).toBeVisible()
  await expect(region.getByText('cooldown / cooldown')).toBeVisible()
  await expect(region.getByText('123ms')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Missing overview APIs')
  await expect(page.locator('body')).not.toContainText('kms://')
  await expect(page.locator('body')).not.toContainText('connectorAccountRef')
  expect(supplierAccountsRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe supplier account visibility error', async ({ page }) => {
  await page.route('/api/admin/supplier-accounts', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Supplier account visibility' })
  await expect(region.getByRole('alert')).toContainText('Could not load supplier accounts.')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
