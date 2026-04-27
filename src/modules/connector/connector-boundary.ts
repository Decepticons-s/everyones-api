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
  const valuesToVisit: unknown[] = [value]
  const visitedObjects = new Set<object>()

  while (valuesToVisit.length > 0) {
    const currentValue = valuesToVisit.pop()

    if (!currentValue || typeof currentValue !== 'object') {
      continue
    }

    if (visitedObjects.has(currentValue)) {
      continue
    }

    visitedObjects.add(currentValue)

    if (Array.isArray(currentValue)) {
      for (const item of currentValue) {
        valuesToVisit.push(item)
      }
      continue
    }

    if (!isPlainObject(currentValue)) {
      throw new Error('connector_result_contains_marketplace_financial_truth')
    }

    for (const [key, entryValue] of Object.entries(currentValue)) {
      if (!allowedConnectorResultKeySet.has(key)) {
        throw new Error('connector_result_contains_marketplace_financial_truth')
      }

      valuesToVisit.push(entryValue)
    }
  }
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
