import { expect, test } from '@playwright/test'

const ADMIN_USER_ID = '10000000-0000-4000-8000-000000000951'

const supplierAccountsEmpty = Object.freeze({ success: true, data: [] })
const walletsEmpty = Object.freeze({ success: true, data: [] })

const auditLogsSuccess = Object.freeze({
  success: true,
  data: [
    Object.freeze({
      id: '90000000-0000-4000-8000-000000000951',
      actorUserId: '10000000-0000-4000-8000-000000000951',
      actorDisplayName: 'Admin One',
      action: 'admin_manual_health_refresh',
      targetType: 'supplier_account',
      targetId: '20000000-0000-4000-8000-000000000951',
      createdAt: '2026-05-20T10:00:00.000Z',
    }),
    Object.freeze({
      id: '90000000-0000-4000-8000-000000000952',
      actorUserId: null,
      actorDisplayName: null,
      action: 'admin_manual_completion_reconcile',
      targetType: 'connector_session',
      targetId: '30000000-0000-4000-8000-000000000951',
      createdAt: '2026-05-20T11:00:00.000Z',
    }),
  ],
})

test.beforeEach(async ({ page }) => {
  await page.route('/api/admin/supplier-accounts', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierAccountsEmpty) })
  })
  await page.route('/api/admin/wallets', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(walletsEmpty) })
  })
})

test('admin page renders audit log visibility from the real admin audit logs API', async ({ page }) => {
  let auditLogsRequestCount = 0
  await page.route('/api/admin/audit-logs', async (route) => {
    auditLogsRequestCount += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(auditLogsSuccess) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Audit log visibility' })
  await expect(region.getByRole('heading', { name: 'Audit log visibility' })).toBeVisible()
  await expect(region.getByText('Admin One')).toBeVisible()
  await expect(region.getByText('System')).toBeVisible()
  await expect(region.getByText('admin_manual_health_refresh')).toBeVisible()
  await expect(region.getByText('admin_manual_completion_reconcile')).toBeVisible()
  await expect(region.getByText('supplier_account')).toBeVisible()
  await expect(region.getByText('connector_session')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('admin-secret@test.com')
  await expect(page.locator('body')).not.toContainText('kms://')
  await expect(page.locator('body')).not.toContainText('metadata')
  expect(auditLogsRequestCount).toBeGreaterThan(0)
})

test('admin page shows a safe audit log visibility error', async ({ page }) => {
  await page.route('/api/admin/audit-logs', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: 'database credential sentinel' }) })
  })

  await page.goto(`/api/auth/dev-session?roles=admin&userId=${ADMIN_USER_ID}`)
  await page.goto('/dashboard')

  const region = page.getByRole('region', { name: 'Audit log visibility' })
  await expect(region.getByRole('alert')).toContainText('Could not load audit logs.')
  await expect(page.locator('body')).not.toContainText('database credential sentinel')
})
