import { NextResponse } from 'next/server'

import { getReadiness } from '@/modules/health/readiness'

export async function GET() {
  const readiness = await getReadiness()
  const status = readiness.status === 'ready' ? 200 : 503

  return NextResponse.json(readiness, { status })
}
