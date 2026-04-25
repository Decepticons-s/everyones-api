import { NextResponse, type NextRequest } from 'next/server'

import { createRequestContext } from '@/modules/observability/request-context'

export function GET(request: NextRequest) {
  const context = createRequestContext(request.headers)

  return NextResponse.json(
    {
      status: 'ok',
      requestId: context.requestId,
    },
    {
      headers: {
        'x-request-id': context.requestId,
      },
    },
  )
}
