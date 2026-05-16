import type { NextRequest } from 'next/server'
import { z } from 'zod'

const maxRequestBodyBytes = 65_536
const textDecoder = new TextDecoder()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type AdminManualParsedRequestBody<Schema extends z.ZodType> =
  | Readonly<{ ok: true; value: z.infer<Schema> }>
  | Readonly<{ ok: false }>

type BoundedRequestTextResult =
  | Readonly<{ ok: true; value: string; byteLength: number }>
  | Readonly<{ ok: false }>

export function createAdminManualUuidRequestBodySchema<FieldName extends string>(fieldName: FieldName) {
  return z.strictObject({
    [fieldName]: z.string().regex(uuidPattern),
  } as { [Key in FieldName]: z.ZodString })
}

export async function parseAdminManualJsonRequestBody<Schema extends z.ZodType>(
  request: NextRequest,
  schema: Schema,
): Promise<AdminManualParsedRequestBody<Schema>> {
  try {
    const contentLength = request.headers.get('content-length')

    if (contentLength !== null) {
      const declaredContentLength = Number(contentLength)

      if (!Number.isInteger(declaredContentLength) || declaredContentLength < 0 || declaredContentLength > maxRequestBodyBytes) {
        return Object.freeze({ ok: false })
      }
    }

    const requestText = await readBoundedRequestText(request)

    if (!requestText.ok) {
      return Object.freeze({ ok: false })
    }

    if (contentLength !== null && Number(contentLength) !== requestText.byteLength) {
      return Object.freeze({ ok: false })
    }

    const rawBody: unknown = JSON.parse(requestText.value)
    const parsedBody = await schema.safeParseAsync(rawBody)

    if (!parsedBody.success) {
      return Object.freeze({ ok: false })
    }

    return Object.freeze({ ok: true, value: parsedBody.data })
  } catch {
    return Object.freeze({ ok: false })
  }
}

async function readBoundedRequestText(request: NextRequest): Promise<BoundedRequestTextResult> {
  const reader = request.body?.getReader()

  if (!reader) {
    return Object.freeze({ ok: true, value: '', byteLength: 0 })
  }

  const chunks: Uint8Array[] = []
  let byteLength = 0

  while (true) {
    const readResult = await reader.read()

    if (readResult.done) {
      return Object.freeze({
        ok: true,
        value: textDecoder.decode(concatenateChunks(chunks, byteLength), { stream: false }),
        byteLength,
      })
    }

    byteLength += readResult.value.byteLength

    if (byteLength > maxRequestBodyBytes) {
      await reader.cancel()
      return Object.freeze({ ok: false })
    }

    chunks.push(readResult.value)
  }
}

function concatenateChunks(chunks: ReadonlyArray<Uint8Array>, byteLength: number): Uint8Array {
  const requestBytes = new Uint8Array(byteLength)
  let offset = 0

  for (const chunk of chunks) {
    requestBytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  return requestBytes
}
