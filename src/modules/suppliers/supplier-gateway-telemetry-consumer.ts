import type {
  SupplierRouteAttemptTelemetryRecord,
  SupplierRouteAttemptEventType,
  SupplierUsageEventTelemetryRecord,
  SupplierUsageEventType,
} from '@/modules/suppliers/supplier-repository'

const MAX_TIMELINE_RECORDS = 5
const PROJECT_UUID_LIKE_GATEWAY_REQUEST_ID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const INVALID_GATEWAY_REQUEST_ID_ERROR = 'supplier_gateway_telemetry_consumer_invalid_gateway_request_id'
const GATEWAY_REQUEST_ID_MISMATCH_ERROR = 'supplier_gateway_telemetry_consumer_gateway_request_id_mismatch'

type SupplierGatewayTelemetryConsumerDependencies = Readonly<{
  listRouteAttemptsByGatewayRequestId: (gatewayRequestId: string) => Promise<readonly SupplierRouteAttemptTelemetryRecord[]>
  listUsageEventsByGatewayRequestId: (gatewayRequestId: string) => Promise<readonly SupplierUsageEventTelemetryRecord[]>
}>

type RouteAttemptTimelineEntry = Readonly<{
  id: string
  gatewayRequestId: string
  kind: 'route_attempt'
  status: SupplierRouteAttemptEventType
  connectorType: 'cliproxy_sidecar' | 'mock'
  routedAt: string
  completedAt: string | null
  failedAt: string | null
}>

type UsageEventTimelineEntry = Readonly<{
  id: string
  gatewayRequestId: string
  kind: 'usage_event'
  eventType: SupplierUsageEventType
  routeAttemptId: string
  occurredAt: string
}>

type TruncatedTimelineEntry = Readonly<{
  kind: 'truncated'
  omittedCount: number
}>

export type SupplierGatewayTelemetryTimelineEntry = RouteAttemptTimelineEntry | UsageEventTimelineEntry | TruncatedTimelineEntry

export type SupplierGatewayTelemetryConsumer = Readonly<{
  listTimelineByGatewayRequestId: (gatewayRequestId: string) => Promise<readonly SupplierGatewayTelemetryTimelineEntry[]>
}>

export function createSupplierGatewayTelemetryConsumer(
  dependencies: SupplierGatewayTelemetryConsumerDependencies,
): SupplierGatewayTelemetryConsumer {
  return Object.freeze({
    listTimelineByGatewayRequestId: async (gatewayRequestId: string) => {
      validateGatewayRequestId(gatewayRequestId)

      const [routeAttempts, usageEvents] = await Promise.all([
        dependencies.listRouteAttemptsByGatewayRequestId(gatewayRequestId),
        dependencies.listUsageEventsByGatewayRequestId(gatewayRequestId),
      ])

      validateRecordGatewayRequestIds(routeAttempts, usageEvents, gatewayRequestId)

      const timeline = Object.freeze(
        [
          ...routeAttempts.map((attempt) =>
            Object.freeze({
              id: attempt.id,
              gatewayRequestId: attempt.gatewayRequestId,
              kind: 'route_attempt' as const,
              status: attempt.status,
              connectorType: attempt.connectorType,
              routedAt: attempt.routedAt,
              completedAt: attempt.completedAt,
              failedAt: attempt.failedAt,
            }),
          ),
          ...usageEvents.map((event) =>
            Object.freeze({
              id: event.id,
              gatewayRequestId: event.gatewayRequestId,
              kind: 'usage_event' as const,
              eventType: event.eventType,
              routeAttemptId: event.routeAttemptId,
              occurredAt: event.occurredAt,
            }),
          ),
        ].sort(compareTimelineEntries),
      )

      if (timeline.length <= MAX_TIMELINE_RECORDS) {
        return timeline
      }

      const keptEntries = timeline.slice(0, MAX_TIMELINE_RECORDS)
      const omittedCount = timeline.length - MAX_TIMELINE_RECORDS

      return Object.freeze([
        ...keptEntries,
        Object.freeze({
          kind: 'truncated' as const,
          omittedCount,
        }),
      ])
    },
  })
}

const USAGE_EVENT_LIFECYCLE_ORDER: Readonly<Record<SupplierUsageEventType, number>> = Object.freeze({
  request_started: 1,
  routed: 2,
  first_token: 3,
  usage_received: 4,
  completed: 5,
  upstream_failed: 6,
  client_aborted: 7,
})

function compareTimelineEntries(a: RouteAttemptTimelineEntry | UsageEventTimelineEntry, b: RouteAttemptTimelineEntry | UsageEventTimelineEntry): number {
  const timestampCompare = getSortTimestamp(a).localeCompare(getSortTimestamp(b))

  if (timestampCompare !== 0) {
    return timestampCompare
  }

  const kindCompare = a.kind.localeCompare(b.kind)
  if (kindCompare !== 0) {
    return kindCompare
  }

  if (a.kind === 'usage_event' && b.kind === 'usage_event') {
    const lifecycleCompare = USAGE_EVENT_LIFECYCLE_ORDER[a.eventType] - USAGE_EVENT_LIFECYCLE_ORDER[b.eventType]
    if (lifecycleCompare !== 0) {
      return lifecycleCompare
    }
  }

  return a.id.localeCompare(b.id)
}

function getSortTimestamp(entry: RouteAttemptTimelineEntry | UsageEventTimelineEntry): string {
  return entry.kind === 'route_attempt' ? entry.routedAt : entry.occurredAt
}

function validateGatewayRequestId(gatewayRequestId: string): void {
  if (!PROJECT_UUID_LIKE_GATEWAY_REQUEST_ID_PATTERN.test(gatewayRequestId)) {
    throw new Error(INVALID_GATEWAY_REQUEST_ID_ERROR)
  }
}

function validateRecordGatewayRequestIds(
  routeAttempts: readonly SupplierRouteAttemptTelemetryRecord[],
  usageEvents: readonly SupplierUsageEventTelemetryRecord[],
  gatewayRequestId: string,
): void {
  for (const attempt of routeAttempts) {
    if (attempt.gatewayRequestId !== gatewayRequestId) {
      throw new Error(GATEWAY_REQUEST_ID_MISMATCH_ERROR)
    }
  }

  for (const event of usageEvents) {
    if (event.gatewayRequestId !== gatewayRequestId) {
      throw new Error(GATEWAY_REQUEST_ID_MISMATCH_ERROR)
    }
  }
}
