import { describe, expect, test, vi } from 'vitest'

import type {
  SupplierRouteAttemptTelemetryRecord,
  SupplierUsageEventTelemetryRecord,
} from '@/modules/suppliers/supplier-repository'
import { createSupplierGatewayTelemetryConsumer } from '@/modules/suppliers/supplier-gateway-telemetry-consumer'

function createRouteAttempt(overrides: Partial<SupplierRouteAttemptTelemetryRecord>): SupplierRouteAttemptTelemetryRecord {
  return Object.freeze({
    id: 'route-1',
    gatewayRequestId: '10000000-0000-0000-0000-000000000001',
    connectorType: 'cliproxy_sidecar',
    status: 'routed',
    routedAt: '2026-04-28T00:00:00.000Z',
    completedAt: null,
    failedAt: null,
    createdAt: '2026-04-28T00:00:00.000Z',
    ...overrides,
  })
}

function createUsageEvent(overrides: Partial<SupplierUsageEventTelemetryRecord>): SupplierUsageEventTelemetryRecord {
  return Object.freeze({
    id: 'usage-1',
    gatewayRequestId: '10000000-0000-0000-0000-000000000001',
    routeAttemptId: 'route-1',
    eventType: 'request_started',
    occurredAt: '2026-04-28T00:00:00.000Z',
    createdAt: '2026-04-28T00:00:00.000Z',
    ...overrides,
  })
}

describe('supplier gateway telemetry consumer', () => {
  test('throws deterministic error and does not call seams when gatewayRequestId is malformed', async () => {
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const listUsageEventsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    await expect(consumer.listTimelineByGatewayRequestId('not-a-uuid')).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_invalid_gateway_request_id',
    )

    expect(listRouteAttemptsByGatewayRequestId).not.toHaveBeenCalled()
    expect(listUsageEventsByGatewayRequestId).not.toHaveBeenCalled()
  })

  test('throws deterministic error and does not call seams when gatewayRequestId is blank or whitespace', async () => {
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const listUsageEventsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    await expect(consumer.listTimelineByGatewayRequestId('')).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_invalid_gateway_request_id',
    )
    await expect(consumer.listTimelineByGatewayRequestId('   \t\n  ')).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_invalid_gateway_request_id',
    )

    expect(listRouteAttemptsByGatewayRequestId).not.toHaveBeenCalled()
    expect(listUsageEventsByGatewayRequestId).not.toHaveBeenCalled()
  })

  test('throws deterministic error and does not call seams when gatewayRequestId has leading or trailing whitespace', async () => {
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const listUsageEventsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    await expect(consumer.listTimelineByGatewayRequestId(' 20000000-0000-0000-0000-000000000002 ')).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_invalid_gateway_request_id',
    )

    expect(listRouteAttemptsByGatewayRequestId).not.toHaveBeenCalled()
    expect(listUsageEventsByGatewayRequestId).not.toHaveBeenCalled()
  })

  test('accepts project UUID-like gatewayRequestId and calls both repository seams once', async () => {
    const gatewayRequestId = '20000000-0000-0000-0000-000000000002'
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () =>
      Object.freeze([
        createRouteAttempt({
          id: 'route-b',
          gatewayRequestId,
          status: 'completed',
          routedAt: '2026-04-28T00:00:01.000Z',
          completedAt: '2026-04-28T00:00:03.000Z',
        }),
        createRouteAttempt({
          id: 'route-a',
          gatewayRequestId,
          status: 'routed',
          routedAt: '2026-04-28T00:00:01.000Z',
        }),
      ]),
    )

    const listUsageEventsByGatewayRequestId = vi.fn(async () =>
      Object.freeze([
        createUsageEvent({
          id: 'usage-z',
          gatewayRequestId,
          eventType: 'completed',
          occurredAt: '2026-04-28T00:00:03.000Z',
          routeAttemptId: 'route-b',
        }),
        createUsageEvent({
          id: 'usage-a',
          gatewayRequestId,
          eventType: 'routed',
          occurredAt: '2026-04-28T00:00:01.000Z',
          routeAttemptId: 'route-a',
        }),
      ]),
    )

    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)

    expect(timeline).toEqual([
      {
        id: 'route-a',
        gatewayRequestId,
        kind: 'route_attempt',
        connectorType: 'cliproxy_sidecar',
        status: 'routed',
        routedAt: '2026-04-28T00:00:01.000Z',
        completedAt: null,
        failedAt: null,
      },
      {
        id: 'route-b',
        gatewayRequestId,
        kind: 'route_attempt',
        connectorType: 'cliproxy_sidecar',
        status: 'completed',
        routedAt: '2026-04-28T00:00:01.000Z',
        completedAt: '2026-04-28T00:00:03.000Z',
        failedAt: null,
      },
      {
        id: 'usage-a',
        gatewayRequestId,
        kind: 'usage_event',
        routeAttemptId: 'route-a',
        eventType: 'routed',
        occurredAt: '2026-04-28T00:00:01.000Z',
      },
      {
        id: 'usage-z',
        gatewayRequestId,
        kind: 'usage_event',
        routeAttemptId: 'route-b',
        eventType: 'completed',
        occurredAt: '2026-04-28T00:00:03.000Z',
      },
    ])

    expect(Object.isFrozen(timeline)).toBe(true)
    expect(timeline.every((entry) => Object.isFrozen(entry))).toBe(true)

    const serialized = JSON.stringify(timeline)
    const forbiddenFields = [
      'payload',
      'raw',
      'upstreamRequestId',
      'presentedKey',
      'storedHash',
      'bearer',
      'prompt',
      'safeMessage',
      'connectorRef',
    ]

    for (const forbiddenField of forbiddenFields) {
      expect(serialized).not.toContain(forbiddenField)
    }
  })

  test('returns frozen empty array when both repository results are empty', async () => {
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
      listUsageEventsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId('30000000-0000-0000-0000-000000000003')

    expect(timeline).toEqual([])
    expect(Object.isFrozen(timeline)).toBe(true)
  })

  test('throws deterministic error when route attempt seam returns mismatched gatewayRequestId', async () => {
    const gatewayRequestId = '50000000-0000-0000-0000-000000000005'
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () =>
      Object.freeze([
        createRouteAttempt({ id: 'route-ok', gatewayRequestId }),
        createRouteAttempt({ id: 'route-bad', gatewayRequestId: '59999999-0000-0000-0000-000000000005' }),
      ]),
    )
    const listUsageEventsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    await expect(consumer.listTimelineByGatewayRequestId(gatewayRequestId)).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_gateway_request_id_mismatch',
    )

    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)
  })

  test('throws deterministic error when usage event seam returns mismatched gatewayRequestId', async () => {
    const gatewayRequestId = '60000000-0000-0000-0000-000000000006'
    const listRouteAttemptsByGatewayRequestId = vi.fn(async () => Object.freeze([]))
    const listUsageEventsByGatewayRequestId = vi.fn(async () =>
      Object.freeze([
        createUsageEvent({ id: 'usage-ok', gatewayRequestId }),
        createUsageEvent({ id: 'usage-bad', gatewayRequestId: '69999999-0000-0000-0000-000000000006' }),
      ]),
    )
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId,
      listUsageEventsByGatewayRequestId,
    })

    await expect(consumer.listTimelineByGatewayRequestId(gatewayRequestId)).rejects.toThrow(
      'supplier_gateway_telemetry_consumer_gateway_request_id_mismatch',
    )

    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listRouteAttemptsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledTimes(1)
    expect(listUsageEventsByGatewayRequestId).toHaveBeenCalledWith(gatewayRequestId)
  })

  test('orders same-timestamp mixed entries deterministically by kind then id', async () => {
    const gatewayRequestId = '41000000-0000-0000-0000-000000000004'
    const tiedTimestamp = '2026-04-28T00:00:10.000Z'
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createRouteAttempt({ id: 'route-z', gatewayRequestId, routedAt: tiedTimestamp }),
        ]),
      ),
      listUsageEventsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createUsageEvent({ id: 'usage-a', gatewayRequestId, occurredAt: tiedTimestamp }),
        ]),
      ),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(timeline).toHaveLength(2)
    expect(timeline[0]).toMatchObject({ kind: 'route_attempt', id: 'route-z' })
    expect(timeline[1]).toMatchObject({ kind: 'usage_event', id: 'usage-a' })
  })

  test('orders same-kind same-timestamp usage entries by lifecycle eventType before id fallback', async () => {
    const gatewayRequestId = '42000000-0000-0000-0000-000000000004'
    const tiedTimestamp = '2026-04-28T00:00:20.000Z'
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
      listUsageEventsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createUsageEvent({
            id: 'usage-b',
            gatewayRequestId,
            occurredAt: tiedTimestamp,
            eventType: 'completed',
          }),
          createUsageEvent({
            id: 'usage-z',
            gatewayRequestId,
            occurredAt: tiedTimestamp,
            eventType: 'request_started',
          }),
          createUsageEvent({
            id: 'usage-a',
            gatewayRequestId,
            occurredAt: tiedTimestamp,
            eventType: 'completed',
          }),
        ]),
      ),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(timeline).toHaveLength(3)
    expect(timeline[0]).toMatchObject({
      kind: 'usage_event',
      id: 'usage-z',
      eventType: 'request_started',
    })
    expect(timeline[1]).toMatchObject({
      kind: 'usage_event',
      id: 'usage-a',
      eventType: 'completed',
    })
    expect(timeline[2]).toMatchObject({
      kind: 'usage_event',
      id: 'usage-b',
      eventType: 'completed',
    })
  })

  test('truncation marker omittedCount stays correct with timestamp ties in mixed list and marker is frozen', async () => {
    const gatewayRequestId = '43000000-0000-0000-0000-000000000004'
    const tiedTimestamp = '2026-04-28T00:00:30.000Z'
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createRouteAttempt({ id: 'route-c', gatewayRequestId, routedAt: tiedTimestamp }),
          createRouteAttempt({ id: 'route-a', gatewayRequestId, routedAt: tiedTimestamp }),
          createRouteAttempt({ id: 'route-b', gatewayRequestId, routedAt: tiedTimestamp }),
        ]),
      ),
      listUsageEventsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createUsageEvent({ id: 'usage-c', gatewayRequestId, occurredAt: tiedTimestamp }),
          createUsageEvent({ id: 'usage-a', gatewayRequestId, occurredAt: tiedTimestamp }),
          createUsageEvent({ id: 'usage-b', gatewayRequestId, occurredAt: tiedTimestamp }),
        ]),
      ),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(timeline).toHaveLength(6)
    expect(timeline[5]).toEqual({ kind: 'truncated', omittedCount: 1 })
    expect(Object.isFrozen(timeline[5])).toBe(true)
  })

  test('returns immutable frozen output in tied-timestamp cases', async () => {
    const gatewayRequestId = '44000000-0000-0000-0000-000000000004'
    const tiedTimestamp = '2026-04-28T00:00:40.000Z'
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([createRouteAttempt({ id: 'route-a', gatewayRequestId, routedAt: tiedTimestamp })]),
      ),
      listUsageEventsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([createUsageEvent({ id: 'usage-a', gatewayRequestId, occurredAt: tiedTimestamp })]),
      ),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(Object.isFrozen(timeline)).toBe(true)
    expect(timeline.every((entry) => Object.isFrozen(entry))).toBe(true)
  })

  test('truncates deterministically and appends a frozen truncated marker when record count exceeds internal max', async () => {
    const gatewayRequestId = '40000000-0000-0000-0000-000000000004'
    const consumer = createSupplierGatewayTelemetryConsumer({
      listRouteAttemptsByGatewayRequestId: vi.fn(async () =>
        Object.freeze([
          createRouteAttempt({ id: 'route-1', gatewayRequestId, routedAt: '2026-04-28T00:00:00.001Z' }),
          createRouteAttempt({ id: 'route-2', gatewayRequestId, routedAt: '2026-04-28T00:00:00.002Z' }),
          createRouteAttempt({ id: 'route-3', gatewayRequestId, routedAt: '2026-04-28T00:00:00.003Z' }),
          createRouteAttempt({ id: 'route-4', gatewayRequestId, routedAt: '2026-04-28T00:00:00.004Z' }),
          createRouteAttempt({ id: 'route-5', gatewayRequestId, routedAt: '2026-04-28T00:00:00.005Z' }),
          createRouteAttempt({ id: 'route-6', gatewayRequestId, routedAt: '2026-04-28T00:00:00.006Z' }),
        ]),
      ),
      listUsageEventsByGatewayRequestId: vi.fn(async () => Object.freeze([])),
    })

    const timeline = await consumer.listTimelineByGatewayRequestId(gatewayRequestId)

    expect(timeline).toHaveLength(6)
    expect(timeline[0]).toMatchObject({ id: 'route-1', kind: 'route_attempt' })
    expect(timeline[4]).toMatchObject({ id: 'route-5', kind: 'route_attempt' })
    expect(timeline[5]).toEqual({ kind: 'truncated', omittedCount: 1 })
    expect(Object.isFrozen(timeline[5])).toBe(true)
  })
})
