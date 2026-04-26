import { describe, expect, test } from 'vitest'

import { createMockSupplierConnector } from '@/modules/connector/mock-supplier-connector'

async function collectEvents<T>(events: AsyncIterable<T>): Promise<readonly T[]> {
  const collectedEvents: T[] = []

  for await (const event of events) {
    collectedEvents.push(event)
  }

  return collectedEvents
}

describe('mock supplier connector contract', () => {
  test('starts a mocked sidecar connection without returning raw credentials', async () => {
    const connector = createMockSupplierConnector()

    const result = await connector.startConnection({ supplierUserId: 'supplier-1', provider: 'openai' })
    const serialized = JSON.stringify(result)

    expect(result).toMatchObject({
      status: 'started',
      connectorType: 'mock',
      provider: 'openai',
      authorizationUrl: 'http://localhost:3010/mock/cliproxy/connect/openai',
    })
    expect(serialized).not.toMatch(/accessToken|refreshToken|authorizationHeader|cookie|apiKey/i)
  })

  test('keeps completion idempotent by connector session reference for safe reconcile', async () => {
    const connector = createMockSupplierConnector()
    const request = Object.freeze({ supplierUserId: 'supplier-1', provider: 'openai' as const, connectorSessionRef: 'mock-session:idempotent-1' })

    const firstCompletion = await connector.completeConnection(request)
    const repeatedCompletion = await connector.completeConnection(request)

    expect(repeatedCompletion).toEqual(firstCompletion)
  })

  test('normalizes mocked streaming lifecycle events for request-attempt finalization', async () => {
    const connector = createMockSupplierConnector({
      streamEvents: [
        { type: 'first_token', occurredAt: '2026-04-25T00:00:00.000Z', upstreamRequestId: 'upstream-1' },
        { type: 'chunk', occurredAt: '2026-04-25T00:00:00.010Z', delta: 'hello' },
        {
          type: 'usage_received',
          occurredAt: '2026-04-25T00:00:00.020Z',
          usage: { inputTokens: 3, outputTokens: 5, billableUnits: 8 },
        },
        { type: 'completed', occurredAt: '2026-04-25T00:00:00.030Z' },
      ],
    })

    const events = await collectEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'mock-account-1',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: true,
      }),
    )

    expect(events.map((event) => event.type)).toEqual(['first_token', 'chunk', 'usage_received', 'completed'])
  })

  test('marks pre-first-token failures as retryable without billing fields', async () => {
    const connector = createMockSupplierConnector({
      streamEvents: [
        {
          type: 'upstream_failed',
          occurredAt: '2026-04-25T00:00:00.000Z',
          retryable: true,
          afterFirstToken: false,
          failureCode: 'upstream_bootstrap_failed',
          safeMessage: 'Upstream failed before streaming started.',
        },
      ],
    })

    const events = await collectEvents(
      connector.executeStreamingRequest({
        supplierAccountId: 'supplier-account-1',
        connectorAccountRef: 'mock-account-1',
        provider: 'openai',
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: true,
      }),
    )
    const serialized = JSON.stringify(events)

    expect(events).toEqual([
      {
        type: 'upstream_failed',
        occurredAt: '2026-04-25T00:00:00.000Z',
        retryable: true,
        afterFirstToken: false,
        failureCode: 'upstream_bootstrap_failed',
        safeMessage: 'Upstream failed before streaming started.',
      },
    ])
    expect(serialized).not.toMatch(/buyerDebit|supplierCredit|platformFee|wallet|ledger/i)
  })
})
