import { NextRequest } from 'next/server'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'

import {
  createAdminManualUuidRequestBodySchema,
  parseAdminManualJsonRequestBody,
} from '@/modules/admin/admin-manual-request-body'

function createRequest(body: string, headers: HeadersInit = {}): NextRequest {
  return new NextRequest('http://localhost/api/admin/test-operation', {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json', ...headers }),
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

  test('rejects oversized declared content before parsing JSON', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(createRequest('{', { 'content-length': '65537' }), schema)

    expect(result).toEqual({ ok: false })
  })

  test.each(['not-a-number', '-1', '1.5'])('rejects invalid declared content length %s', async (contentLength) => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(createRequest('{}', { 'content-length': contentLength }), schema)

    expect(result).toEqual({ ok: false })
  })

  test('rejects declared content length that is smaller than the actual body', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')
    const body = JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })

    const result = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': String(body.length - 1) }), schema)
    const control = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': String(body.length) }), schema)

    expect(result).toEqual({ ok: false })
    expect(control).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-000000000001' } })
  })

  test('rejects declared content length that is larger than the actual body', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')
    const body = JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })

    const result = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': String(body.length + 1) }), schema)
    const control = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': String(body.length) }), schema)

    expect(result).toEqual({ ok: false })
    expect(control).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-000000000001' } })
  })

  test('rejects content-length zero when body is non-empty', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')
    const body = JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })

    const result = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': '0' }), schema)
    const control = await parseAdminManualJsonRequestBody(createRequest(body), schema)

    expect(result).toEqual({ ok: false })
    expect(control).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-000000000001' } })
  })

  test('rejects declared content length based on string length when UTF-8 byte length is larger', async () => {
    const schema = z.string().min(1)
    const body = JSON.stringify('é')

    const result = await parseAdminManualJsonRequestBody(createRequest(body, { 'content-length': String(body.length) }), schema)
    const control = await parseAdminManualJsonRequestBody(
      createRequest(body, { 'content-length': String(Buffer.byteLength(body, 'utf8')) }),
      schema,
    )

    expect(result).toEqual({ ok: false })
    expect(control).toEqual({ ok: true, value: 'é' })
  })

  test('rejects oversized actual content without a content-length header', async () => {
    const schema = z.string().min(1)

    const result = await parseAdminManualJsonRequestBody(createRequest(JSON.stringify('a'.repeat(65_537))), schema)

    expect(result).toEqual({ ok: false })
  })

  test('accepts actual content at the body size limit', async () => {
    const schema = z.string().min(1)
    const body = JSON.stringify('a'.repeat(65_534))

    const result = await parseAdminManualJsonRequestBody(createRequest(body), schema)

    expect(body.length).toBe(65_536)
    expect(result).toEqual({ ok: true, value: 'a'.repeat(65_534) })
  })

  test('rejects unknown keys for strict request bodies', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001', extra: 'not-allowed' })),
      schema,
    )
    const control = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })),
      schema,
    )

    expect(result).toEqual({ ok: false })
    expect(control).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-000000000001' } })
  })

  test('rejects empty body for strict object schemas', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(createRequest('', { 'content-length': '0' }), schema)

    expect(result).toEqual({ ok: false })
  })

  test('accepts uppercase UUID letters for UUID field values', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')

    const result = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-ABCDEFABCDEF' })),
      schema,
    )

    expect(result).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-ABCDEFABCDEF' } })
  })

  test('rejects missing, non-string, wrong-case key, and non-UUID field values', async () => {
    const schema = createAdminManualUuidRequestBodySchema('connectorSessionId')
    const invalidBodies = [
      {},
      { connectorSessionId: 42 },
      { ConnectorSessionId: '40000000-0000-0000-0000-000000000001' },
      { connectorSessionId: '' },
      { connectorSessionId: 'not-a-uuid' },
      { connectorSessionId: '40000000-0000-0000-0000-000000000001 ' },
    ]

    const results = await Promise.all(
      invalidBodies.map((body) => parseAdminManualJsonRequestBody(createRequest(JSON.stringify(body)), schema)),
    )
    const control = await parseAdminManualJsonRequestBody(
      createRequest(JSON.stringify({ connectorSessionId: '40000000-0000-0000-0000-000000000001' })),
      schema,
    )

    expect(results).toEqual(invalidBodies.map(() => ({ ok: false })))
    expect(control).toEqual({ ok: true, value: { connectorSessionId: '40000000-0000-0000-0000-000000000001' } })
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
