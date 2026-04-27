import { NextRequest } from 'next/server'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'

import {
  createAdminManualUuidRequestBodySchema,
  parseAdminManualJsonRequestBody,
} from '@/modules/admin/admin-manual-request-body'

function createRequest(body: string): NextRequest {
  return new NextRequest('http://localhost/api/admin/test-operation', {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json' }),
    body,
  })
}

describe('admin manual request body parser', () => {
  test('returns parsed value for a strict UUID field body', async () => {
    const schema = createAdminManualUuidRequestBodySchema('supplierAccountId')

    const result = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })),
      schema,
    )

    expect(result).toEqual({
      ok: true,
      value: { supplierAccountId: '40000000-0000-0000-0000-000000000001' },
    })
  })

  test('rejects malformed JSON without throwing', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(createRequest('{'), schema)

    expect(result).toEqual({ ok: false })
  })

  test('rejects unknown keys for strict request bodies', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' })),
      schema,
    )

    expect(result).toEqual({ ok: false })
  })

  test('rejects missing, non-string, and non-UUID field values', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')
    const invalidBodies = [
      {},
      { connectorSessionId: 42 },
      { connectorSessionId: '' },
      { connectorSessionId: 'not-a-uuid' },
      { connectorSessionId: '40000000-0000-0000-0000-000000000001 ' },
    ]

    const results = await Promise.all(
      invalidBodies.map((body) => parseAdminManualJsonRequestBody(createRequest(JSON.stringify(body)), schema)),
    )

    expect(results).toEqual(invalidBodies.map(() => ({ ok: false })))
  })

  test('supports non-UUID schemas without changing parser behavior', async () => {
    const schema = z.strictObject({ operationId: z.string().min(1) })

    const result = await parseAdminManualJsonRequestBody(createRequest(JSON.stringify({ operationId: 'operation-1' })), schema)

    expect(result).toEqual({ ok: true, value: { operationId: 'operation-1' } })
  })

  test('supports async Zod schemas', async () => {
    const schema = z.strictObject({
      operationId: z.string().refine(async (value) => value === 'operation-1'),
    })

    const result = await parseAdminManualJsonRequestBody(createRequest(JSON.stringify({ operationId: 'operation-1' })), schema)

    expect(result).toEqual({ ok: true, value: { operationId: 'operation-1' } })
  })
})
