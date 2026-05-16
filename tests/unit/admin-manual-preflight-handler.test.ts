import { NextRequest, NextResponse } from 'next/server'
import { describe, expect, test, vi } from 'vitest'

import { createAdminManualPreflightHandler } from '@/modules/admin/admin-manual-preflight-handler'

function createRequest(): NextRequest {
  return new NextRequest('http://localhost/api/admin/test-operation', {
    method: 'POST',
    body: '{}',
  })
}

describe('admin manual preflight handler', () => {
  test('returns preflight response and does not execute when preflight fails', async () => {
    const request = createRequest()
    const response = NextResponse.json({ success: false, data: null, error: 'unauthorized' }, { status: 401 })
    const preflight = vi.fn().mockResolvedValue(Object.freeze({ ok: false, response }))
    const execute = vi.fn()
    const handler = createAdminManualPreflightHandler(preflight, execute)

    const result = await handler(request)

    expect(result).toBe(response)
    expect(preflight).toHaveBeenCalledWith(request)
    expect(execute).not.toHaveBeenCalled()
  })

  test('executes with preflight value when preflight succeeds', async () => {
    const request = createRequest()
    const value = Object.freeze({ supplierAccountId: '40000000-0000-0000-0000-000000000001' })
    const response = NextResponse.json({ success: true, data: { ok: true }, error: null })
    const preflight = vi.fn().mockResolvedValue(Object.freeze({ ok: true, value }))
    const execute = vi.fn().mockResolvedValue(response)
    const handler = createAdminManualPreflightHandler(preflight, execute)

    const result = await handler(request)

    expect(result).toBe(response)
    expect(preflight).toHaveBeenCalledWith(request)
    expect(execute).toHaveBeenCalledWith(value)
  })

  test('propagates preflight failures', async () => {
    const error = new Error('preflight failed')
    const preflight = vi.fn().mockRejectedValue(error)
    const execute = vi.fn()
    const handler = createAdminManualPreflightHandler(preflight, execute)

    await expect(handler(createRequest())).rejects.toBe(error)
    expect(execute).not.toHaveBeenCalled()
  })

  test('propagates execute failures', async () => {
    const error = new Error('execute failed')
    const preflight = vi.fn().mockResolvedValue(Object.freeze({ ok: true, value: Object.freeze({ id: 'value' }) }))
    const execute = vi.fn().mockRejectedValue(error)
    const handler = createAdminManualPreflightHandler(preflight, execute)

    await expect(handler(createRequest())).rejects.toBe(error)
  })
})
