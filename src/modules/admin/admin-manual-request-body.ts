import type { NextRequest } from 'next/server'
import { z } from 'zod'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type AdminManualParsedRequestBody<Schema extends z.ZodType> =
  | Readonly<{ ok: true; value: z.infer<Schema> }>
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
    const rawBody: unknown = await request.json()
    const parsedBody = await schema.safeParseAsync(rawBody)

    if (!parsedBody.success) {
      return Object.freeze({ ok: false })
    }

    return Object.freeze({ ok: true, value: parsedBody.data })
  } catch {
    return Object.freeze({ ok: false })
  }
}
