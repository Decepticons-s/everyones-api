export type LogLevel = 'info' | 'warn' | 'error'

export type StructuredLogEvent = Readonly<{
  level: LogLevel
  event: string
  requestId?: string
  metadata?: Readonly<Record<string, unknown>>
}>

export function createStructuredLog(event: StructuredLogEvent): string {
  return JSON.stringify({
    level: event.level,
    event: event.event,
    requestId: event.requestId,
    metadata: event.metadata ?? {},
    timestamp: new Date().toISOString(),
  })
}
