import type { NextRequest, NextResponse } from 'next/server'

export type AdminManualPreflightResult<Value> = Readonly<{ ok: true; value: Value }> | Readonly<{ ok: false; response: NextResponse }>

export function createAdminManualPreflightHandler<Value>(
  preflight: (request: NextRequest) => Promise<AdminManualPreflightResult<Value>>,
  execute: (value: Value) => Promise<NextResponse>,
): (request: NextRequest) => Promise<NextResponse> {
  return async function handleAdminManualPreflight(request: NextRequest): Promise<NextResponse> {
    const preflightResult = await preflight(request)

    if (!preflightResult.ok) {
      return preflightResult.response
    }

    return await execute(preflightResult.value)
  }
}
