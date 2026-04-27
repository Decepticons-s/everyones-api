import { describe, expect, test } from 'vitest'

import {
  mapAdminManualCompletionReconcileServiceError,
  mapAdminManualHealthRefreshServiceError,
} from '@/modules/admin/admin-manual-service-error-mapping'

describe('admin manual service error mapping', () => {
  test('maps completion reconcile not found to 404', () => {
    expect(mapAdminManualCompletionReconcileServiceError(new Error('supplier_connector_session_not_found'))).toEqual({
      status: 404,
      error: 'supplier_connector_session_not_found',
    })
  })

  test('maps health refresh not found to 404', () => {
    expect(mapAdminManualHealthRefreshServiceError(new Error('supplier_account_not_found'))).toEqual({
      status: 404,
      error: 'supplier_account_not_found',
    })
  })

  test('maps shared invalid status transition to 409', () => {
    expect(mapAdminManualCompletionReconcileServiceError(new Error('invalid_supplier_status_transition'))).toEqual({
      status: 409,
      error: 'invalid_supplier_status_transition',
    })
    expect(mapAdminManualHealthRefreshServiceError(new Error('invalid_supplier_status_transition'))).toEqual({
      status: 409,
      error: 'invalid_supplier_status_transition',
    })
  })

  test('maps explicit connector operation failures to 502', () => {
    expect(mapAdminManualCompletionReconcileServiceError(new Error('supplier_connector_operation_failed'))).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError(new Error('supplier_connector_operation_failed'))).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
  })

  test('maps AggregateError inner known errors for completion reconcile', () => {
    const aggregateError = new AggregateError([
      new Error('raw sidecar body'),
      new Error('supplier_connector_session_not_found'),
    ])

    expect(mapAdminManualCompletionReconcileServiceError(aggregateError)).toEqual({
      status: 404,
      error: 'supplier_connector_session_not_found',
    })
  })

  test('maps nested AggregateError inner known errors for health refresh', () => {
    const aggregateError = new AggregateError([
      new Error('raw sidecar body'),
      new AggregateError([
        new Error('another unknown error'),
        new Error('supplier_account_not_found'),
      ]),
    ])

    expect(mapAdminManualHealthRefreshServiceError(aggregateError)).toEqual({
      status: 404,
      error: 'supplier_account_not_found',
    })
  })

  test('maps known completion reconcile errors found only in nested Error.cause chains', () => {
    const error = new Error('top level unknown error', {
      cause: new Error('middle unknown error', {
        cause: new Error('supplier_connector_session_not_found'),
      }),
    })

    expect(mapAdminManualCompletionReconcileServiceError(error)).toEqual({
      status: 404,
      error: 'supplier_connector_session_not_found',
    })
  })

  test('maps known health refresh errors found in AggregateError cause chains', () => {
    const error = new AggregateError([new Error('raw sidecar body')], 'aggregate unknown', {
      cause: new Error('invalid_supplier_status_transition'),
    })

    expect(mapAdminManualHealthRefreshServiceError(error)).toEqual({
      status: 409,
      error: 'invalid_supplier_status_transition',
    })
  })

  test('maps unknown errors to generic connector operation failures', () => {
    expect(mapAdminManualCompletionReconcileServiceError(new Error('raw sidecar body'))).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError('raw sidecar body')).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
  })

  test('returns frozen mapping results', () => {
    expect(Object.isFrozen(mapAdminManualCompletionReconcileServiceError(new Error('raw sidecar body')))).toBe(true)
    expect(Object.isFrozen(mapAdminManualHealthRefreshServiceError(new Error('raw sidecar body')))).toBe(true)
  })
})
