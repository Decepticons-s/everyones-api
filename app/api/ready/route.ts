import { NextResponse } from 'next/server'

import { toPublicCombinedHealth } from '@/modules/health/health'
import { getReadiness } from '@/modules/health/readiness'
import { createStructuredLog } from '@/modules/observability/logger'

export async function GET() {
  try {
    const readiness = await getReadiness()
    const status = readiness.status === 'ready' ? 200 : 503

    return NextResponse.json(toPublicCombinedHealth(readiness), { status })
  } catch (error) {
    writeReadinessUnavailableLog(error)
    return NextResponse.json(Object.freeze({ status: 'degraded' as const }), { status: 503 })
  }
}

function writeReadinessUnavailableLog(error: unknown): void {
  const errorName = error instanceof Error ? error.name : 'UnknownError'
  try {
    process.stderr.write(
      `${createStructuredLog({
        level: 'error',
        event: 'api_ready_unavailable',
        metadata: Object.freeze({ errorName }),
      })}\n`,
    )
  } catch {
    // Best-effort telemetry only.
  }
}
