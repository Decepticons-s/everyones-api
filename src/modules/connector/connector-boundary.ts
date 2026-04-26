const allowedConnectorResultKeys = Object.freeze([
  'accountLabel',
  'afterFirstToken',
  'authorizationUrl',
  'billableUnits',
  'checkedAt',
  'completedAt',
  'connectedAt',
  'connectorAccountRef',
  'connectorSessionRef',
  'connectorType',
  'content',
  'cooldownUntil',
  'delta',
  'encryptedCredentialRef',
  'expiresAt',
  'failureCode',
  'healthState',
  'inputTokens',
  'lastTokenRefreshAt',
  'messages',
  'model',
  'occurredAt',
  'outputTokens',
  'provider',
  'reason',
  'retryable',
  'role',
  'safeMessage',
  'status',
  'stream',
  'supplierAccountId',
  'supportedModels',
  'type',
  'upstreamRequestId',
  'usage',
] as const)

const allowedConnectorResultKeySet: ReadonlySet<string> = new Set(allowedConnectorResultKeys)

export function assertConnectorResultHasNoFinancialTruth(value: unknown): void {
  assertAllowedConnectorKeys(value)
}

function assertAllowedConnectorKeys(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach((item) => assertAllowedConnectorKeys(item))
    return
  }

  if (!value || typeof value !== 'object') {
    return
  }

  for (const [key, entryValue] of Object.entries(value)) {
    if (!allowedConnectorResultKeySet.has(key)) {
      throw new Error('connector_result_contains_marketplace_financial_truth')
    }

    assertAllowedConnectorKeys(entryValue)
  }
}
