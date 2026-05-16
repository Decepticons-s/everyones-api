import { describe, expect, test, vi } from 'vitest'

import type { DatabaseClient } from '@/modules/database/postgres'
import { createSupplierRepository } from '@/modules/suppliers/supplier-repository'

const createQueryMock = () => {
  const queryMock = vi.fn<(text: string, values?: readonly unknown[]) => void>()

  const query: DatabaseClient['query'] = async <Row>(text: string, values?: readonly unknown[]) => {
    queryMock(text, values)
    return Object.freeze({ rows: [] as readonly Row[] })
  }

  return Object.freeze({ query, queryMock })
}

describe('supplier repository telemetry read input validation', () => {
  test('accepts project UUID-like gatewayRequestId fixture for route attempts read seam and reaches query', async () => {
    const { query, queryMock } = createQueryMock()
    const repository = createSupplierRepository({ query })
    const gatewayRequestId = '30000000-0000-0000-0000-000000000511'

    await expect(repository.listRouteAttemptsByGatewayRequestId(gatewayRequestId)).resolves.toEqual([])
    expect(queryMock).toHaveBeenCalledTimes(1)
    expect(queryMock).toHaveBeenCalledWith(expect.any(String), [gatewayRequestId])
  })

  test('accepts project UUID-like gatewayRequestId fixture for usage events read seam and reaches query', async () => {
    const { query, queryMock } = createQueryMock()
    const repository = createSupplierRepository({ query })
    const gatewayRequestId = '30000000-0000-0000-0000-000000000512'

    await expect(repository.listUsageEventsByGatewayRequestId(gatewayRequestId)).resolves.toEqual([])
    expect(queryMock).toHaveBeenCalledTimes(1)
    expect(queryMock).toHaveBeenCalledWith(expect.any(String), [gatewayRequestId])
  })

  test('rejects malformed gatewayRequestId for route attempts read seam before querying', async () => {
    const { query, queryMock } = createQueryMock()
    const repository = createSupplierRepository({ query })

    await expect(repository.listRouteAttemptsByGatewayRequestId('not-a-uuid')).rejects.toThrow(
      'supplier_repository_invalid_gateway_request_id',
    )
    expect(queryMock).not.toHaveBeenCalled()
  })

  test('rejects malformed gatewayRequestId for usage events read seam before querying', async () => {
    const { query, queryMock } = createQueryMock()
    const repository = createSupplierRepository({ query })

    await expect(repository.listUsageEventsByGatewayRequestId('still-not-a-uuid')).rejects.toThrow(
      'supplier_repository_invalid_gateway_request_id',
    )
    expect(queryMock).not.toHaveBeenCalled()
  })
})
