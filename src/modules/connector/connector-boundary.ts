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
  'function',
  'healthState',
  'id',
  'index',
  'inputTokens',
  'lastTokenRefreshAt',
  'messages',
  'model',
  'name',
  'occurredAt',
  'outputTokens',
  'planTier',
  'provider',
  'reason',
  'retryable',
  'role',
  'safeMessage',
  'status',
  'stream',
  'supplierAccountId',
  'supportedModels',
  'arguments',
  'type',
  'toolCallDelta',
  'upstreamRequestId',
  'usage',
] as const)

const allowedConnectorResultKeySet: ReadonlySet<string> = new Set(allowedConnectorResultKeys)
const CONNECTOR_BOUNDARY_ERROR = 'connector_result_contains_marketplace_financial_truth'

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

    const ownPropertyDescriptors = getOwnPropertyDescriptorsOrThrow(currentValue)
    assertNoAccessorDescriptors(ownPropertyDescriptors)
    assertNoSymbolKeys(currentValue)

    if (Array.isArray(currentValue)) {
      for (const [key, descriptor] of Object.entries(ownPropertyDescriptors)) {
        if (!descriptor.enumerable || key === 'length') {
          continue
        }

        valuesToVisit.push(descriptor.value)
      }
      continue
    }

    if (!isPlainObject(currentValue)) {
      throwConnectorBoundaryError()
    }

    for (const [key, descriptor] of Object.entries(ownPropertyDescriptors)) {
      if (!descriptor.enumerable) {
        continue
      }

      if (!allowedConnectorResultKeySet.has(key)) {
        throwConnectorBoundaryError()
      }

      valuesToVisit.push(descriptor.value)
    }
  }
}

function getOwnPropertyDescriptorsOrThrow(value: object): PropertyDescriptorMap {
  try {
    return Object.getOwnPropertyDescriptors(value)
  } catch {
    throwConnectorBoundaryError()
  }
}

function assertNoAccessorDescriptors(descriptors: PropertyDescriptorMap): void {
  for (const descriptor of Object.values(descriptors)) {
    if (descriptor.get || descriptor.set) {
      throwConnectorBoundaryError()
    }
  }
}

function assertNoSymbolKeys(value: object): void {
  try {
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throwConnectorBoundaryError()
    }
  } catch {
    throwConnectorBoundaryError()
  }
}

function isPlainObject(value: object): boolean {
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    throwConnectorBoundaryError()
  }
}

function throwConnectorBoundaryError(): never {
  throw new Error(CONNECTOR_BOUNDARY_ERROR)
}
