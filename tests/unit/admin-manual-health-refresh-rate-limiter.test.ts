import { createAdminManualHealthRefreshRateLimiter } from '@/modules/admin/admin-manual-health-refresh-rate-limiter'

import { runAdminManualRateLimiterSharedCases } from './helpers/admin-manual-rate-limiter-shared-cases'

runAdminManualRateLimiterSharedCases({
  suiteName: 'admin manual health refresh rate limiter',
  createRateLimiter: createAdminManualHealthRefreshRateLimiter,
  buildInput: (supplierAccountId) => ({ supplierAccountId }),
  primaryKey: '40000000-0000-0000-0000-000000000001',
  secondaryKey: '40000000-0000-0000-0000-000000000002',
  tertiaryKey: '40000000-0000-0000-0000-000000000003',
})
