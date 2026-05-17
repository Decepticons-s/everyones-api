import { describe, expect, test } from 'vitest'

import { adminManualSafeSupplierAccountSuccessDataSchema } from '@/modules/admin/admin-manual-safe-account-response'
import type { SupplierAccountView } from '@/modules/suppliers/supplier-service'

function createAccountView(): SupplierAccountView {
  return Object.freeze({
    id: '40000000-0000-0000-0000-000000000101',
    supplierUserId: '50000000-0000-0000-0000-000000000201',
    provider: 'openai',
    planTier: null,
    accountLabel: 'OpenAI Account',
    connectorType: 'cliproxy_sidecar',
    status: 'active',
    healthState: 'healthy',
    lastHealthCheckAt: '2026-04-26T00:00:00.000Z',
    lastTokenRefreshAt: null,
    cooldownUntil: null,
    failureCountRecent: 0,
    latencyEwmaMs: null,
    createdAt: '2026-04-26T00:00:00.000Z',
    updatedAt: '2026-04-26T00:00:00.000Z',
    disabledAt: null,
  })
}

describe('admin manual safe account response schema', () => {
  test('accepts a supplier account view wrapped in success data', () => {
    const account = createAccountView()

    expect(adminManualSafeSupplierAccountSuccessDataSchema.parse({ account })).toEqual({ account })
  })

  test('strips unexpected sensitive fields from account and top-level data', () => {
    const parsed = adminManualSafeSupplierAccountSuccessDataSchema.parse({
      account: {
        ...createAccountView(),
        connectorAccountRef: 'sensitive-account-ref',
        encryptedCredentialRef: 'sensitive-credential-ref',
        connectorSessionRef: 'sensitive-session-ref',
        reservationToken: 'sensitive-reservation-token',
        sidecarBody: 'sensitive-sidecar-body',
        bearerToken: 'sensitive-bearer-token',
      },
      token: 'sensitive-token',
      stack: 'sensitive-stack',
    })

    const serialized = JSON.stringify(parsed)
    expect(serialized).not.toContain('connectorAccountRef')
    expect(serialized).not.toContain('encryptedCredentialRef')
    expect(serialized).not.toContain('connectorSessionRef')
    expect(serialized).not.toContain('reservationToken')
    expect(serialized).not.toContain('sidecarBody')
    expect(serialized).not.toContain('bearerToken')
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('stack')
    expect(serialized).not.toContain('sensitive-account-ref')
    expect(serialized).not.toContain('sensitive-credential-ref')
    expect(serialized).not.toContain('sensitive-session-ref')
    expect(serialized).not.toContain('sensitive-reservation-token')
    expect(serialized).not.toContain('sensitive-sidecar-body')
    expect(serialized).not.toContain('sensitive-bearer-token')
    expect(serialized).not.toContain('sensitive-token')
    expect(serialized).not.toContain('sensitive-stack')
  })

  test('rejects invalid account view shapes', () => {
    expect(() =>
      adminManualSafeSupplierAccountSuccessDataSchema.parse({
        account: {
          ...createAccountView(),
          connectorType: 'unexpected_connector',
        },
      }),
    ).toThrow()
  })
})
