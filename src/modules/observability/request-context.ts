import { randomUUID } from 'node:crypto'

export type RequestContext = Readonly<{
  requestId: string
  startedAt: Date
}>

export function createRequestContext(headers: Headers): RequestContext {
  const requestId = headers.get('x-request-id') ?? `req_${randomUUID()}`

  return Object.freeze({
    requestId,
    startedAt: new Date(),
  })
}
