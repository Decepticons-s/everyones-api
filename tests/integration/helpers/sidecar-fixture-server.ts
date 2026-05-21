import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export type SidecarFixtureMode = 'success' | 'malformed'

export type SidecarFixtureServer = Readonly<{
  baseUrl: string
  authorizationAllowlistEntry: Readonly<{
    protocol: 'http:'
    hostname: '127.0.0.1'
    port: string
    pathPrefix: '/oauth'
  }>
  setMode: (mode: SidecarFixtureMode) => void
  getStreamRequestCount: () => number
  stop: () => Promise<void>
}>

const STREAM_PATH = '/supplier-chat/completions/stream'

type SidecarStreamRequest = Readonly<{
  stream?: unknown
  model?: unknown
  supplierAccountId?: unknown
  connectorAccountRef?: unknown
  authId?: unknown
  executionSessionId?: unknown
  provider?: unknown
}>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseSidecarStreamRequest(value: unknown): SidecarStreamRequest | null {
  if (!isPlainObject(value)) {
    return null
  }

  return value
}

function writeInvalidPayload(response: ServerResponse<IncomingMessage>): void {
  response.statusCode = 400
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(JSON.stringify({ error: 'invalid_payload' }))
}

function writeJsonLines(response: ServerResponse<IncomingMessage>, lines: readonly string[]): void {
  response.statusCode = 200
  response.setHeader('content-type', 'application/x-ndjson; charset=utf-8')
  response.end(`${lines.join('\n')}\n`)
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []

    request.on('data', (chunk: Uint8Array) => {
      chunks.push(chunk)
    })

    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'))
    })

    request.on('error', (error) => {
      reject(error)
    })
  })
}

export async function createSidecarFixtureServer(): Promise<SidecarFixtureServer> {
  let mode: SidecarFixtureMode = 'success'
  let streamRequestCount = 0

  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== STREAM_PATH) {
      response.statusCode = 404
      response.end('not_found')
      return
    }

    streamRequestCount += 1

    let parsedRequest: SidecarStreamRequest | null = null
    try {
      const requestBody = await readBody(request)
      const parsedBody: unknown = JSON.parse(requestBody)
      parsedRequest = parseSidecarStreamRequest(parsedBody)
    } catch {
      writeInvalidPayload(response)
      return
    }

    if (
      parsedRequest === null
      || parsedRequest.stream !== true
      || typeof parsedRequest.model !== 'string'
      || typeof parsedRequest.supplierAccountId !== 'string'
      || typeof parsedRequest.connectorAccountRef !== 'string'
      || typeof parsedRequest.authId !== 'string'
      || typeof parsedRequest.executionSessionId !== 'string'
      || parsedRequest.provider !== 'openai'
    ) {
      writeInvalidPayload(response)
      return
    }

    if (mode === 'malformed') {
      writeJsonLines(response, Object.freeze([
        '{"type":"first_token","occurredAt":"2026-04-28T00:00:00.000Z","upstreamRequestId":"fixture-req-1"}',
        '{"type":"chunk","occurredAt":"2026-04-28T00:00:00.001Z","delta":"fixture_non_secret_sentinel_should_not_leak"}',
        'this is not json',
      ]))
      return
    }

    writeJsonLines(response, Object.freeze([
      '{"type":"first_token","occurredAt":"2026-04-28T00:00:00.000Z","upstreamRequestId":"fixture-req-1"}',
      '{"type":"chunk","occurredAt":"2026-04-28T00:00:00.001Z","delta":"hello "}',
      '{"type":"chunk","occurredAt":"2026-04-28T00:00:00.002Z","delta":"sidecar"}',
      '{"type":"usage_received","occurredAt":"2026-04-28T00:00:00.003Z","usage":{"inputTokens":5,"outputTokens":2,"billableUnits":7}}',
      '{"type":"completed","occurredAt":"2026-04-28T00:00:00.004Z"}',
    ]))
  })

  await new Promise<void>((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve())
    server.on('error', reject)
  })

  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('sidecar_fixture_address_unavailable')
  }

  const port = String(address.port)

  return Object.freeze({
    baseUrl: `http://127.0.0.1:${port}`,
    authorizationAllowlistEntry: Object.freeze({
      protocol: 'http:' as const,
      hostname: '127.0.0.1' as const,
      port,
      pathPrefix: '/oauth' as const,
    }),
    setMode: (nextMode) => {
      mode = nextMode
    },
    getStreamRequestCount: () => streamRequestCount,
    stop: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error)
            return
          }

          resolve()
        })
      })
    },
  })
}
