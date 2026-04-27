import { createAdminManualReconcileRateLimiter } from '@/modules/admin/admin-manual-reconcile-rate-limiter'

import { runAdminManualRateLimiterSharedCases } from './helpers/admin-manual-rate-limiter-shared-cases'

runAdminManualRateLimiterSharedCases({
  suiteName: 'admin manual reconcile rate limiter',
  createRateLimiter: createAdminManualReconcileRateLimiter,
  buildInput: (connectorSessionId) => ({ connectorSessionId }),
  primaryKey: 'session-a',
  secondaryKey: 'session-b',
  tertiaryKey: 'session-c',
})
