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

  test('maps supplier cleanup operation failures to the same generic 502 contract when present at top-level with nested known causes', () => {
    const completionError = new Error('supplier_cleanup_operation_failed', {
      cause: new Error('supplier_connector_session_not_found'),
    })
    const healthError = new Error('supplier_cleanup_operation_failed', {
      cause: new Error('supplier_account_not_found'),
    })

    expect(mapAdminManualCompletionReconcileServiceError(completionError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError(healthError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
  })

  test('maps nested supplier cleanup operation failures from AggregateError trees to the same generic 502 contract', () => {
    const completionError = new AggregateError([
      new Error('raw sidecar body'),
      new AggregateError([new Error('supplier_cleanup_operation_failed')]),
    ])
    const healthError = new AggregateError([
      new Error('raw sidecar body'),
      new AggregateError([new Error('supplier_cleanup_operation_failed')]),
    ])

    expect(mapAdminManualCompletionReconcileServiceError(completionError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError(healthError)).toEqual({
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

  test('maps unknown raw and token-like inputs to generic connector operation failures across Error shapes', () => {
    const unknownError = new Error('sidecar response body: {"token":"synthetic-test-token-live-sentinel"}')
    const unknownCauseError = new Error('top-level unknown', {
      cause: new Error('Bearer synthetic-test-token-prod-sentinel leaked from supplier'),
    })
    const unknownAggregateError = new AggregateError([
      new Error('x-api-key=super-secret'),
      new Error('raw upstream body with oauth_token=abc123'),
    ])

    const thrownValues: unknown[] = [
      unknownError,
      unknownCauseError,
      unknownAggregateError,
      'Authorization: Bearer secret-token',
      { message: 'supplier_account_not_found', token: 'secret' },
      42,
      null,
      undefined,
    ]

    for (const thrownValue of thrownValues) {
      expect(mapAdminManualCompletionReconcileServiceError(thrownValue)).toEqual({
        status: 502,
        error: 'supplier_connector_operation_failed',
      })
      expect(mapAdminManualHealthRefreshServiceError(thrownValue)).toEqual({
        status: 502,
        error: 'supplier_connector_operation_failed',
      })
    }
  })

  test('maps known errors correctly when nested under mixed unknown causes and aggregates', () => {
    const completionError = new Error('raw sidecar body with token=abc', {
      cause: new AggregateError([
        new Error('Bearer sk-secret'),
        new Error('supplier_connector_session_not_found'),
      ]),
    })

    expect(mapAdminManualCompletionReconcileServiceError(completionError)).toEqual({
      status: 404,
      error: 'supplier_connector_session_not_found',
    })

    const healthError = new AggregateError(
      [new Error('sidecar body credentials=secret')],
      'aggregate unknown',
      {
        cause: new Error('noise', {
          cause: new Error('supplier_account_not_found'),
        }),
      },
    )

    expect(mapAdminManualHealthRefreshServiceError(healthError)).toEqual({
      status: 404,
      error: 'supplier_account_not_found',
    })
  })

  test('handles cyclic cause and aggregate structures without hanging', () => {
    const first = new Error('first unknown')
    const second = new Error('second unknown')

    Object.defineProperty(first, 'cause', {
      value: second,
      configurable: true,
    })
    Object.defineProperty(second, 'cause', {
      value: first,
      configurable: true,
    })

    expect(mapAdminManualCompletionReconcileServiceError(first)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })

    const knownHealthError = new Error('supplier_account_not_found')
    const aggregate = new AggregateError([new Error('raw sidecar body'), knownHealthError], 'aggregate unknown')
    const wrapper = new Error('wrapper unknown')

    Object.defineProperty(wrapper, 'cause', {
      value: aggregate,
      configurable: true,
    })
    Object.defineProperty(aggregate, 'cause', {
      value: wrapper,
      configurable: true,
    })

    expect(mapAdminManualHealthRefreshServiceError(wrapper)).toEqual({
      status: 404,
      error: 'supplier_account_not_found',
    })
  }, 200)

  test('falls back safely when AggregateError internals throw while traversing nested failures', () => {
    const aggregateError = new AggregateError([new Error('supplier_account_not_found')], 'wrapper')

    Object.defineProperty(aggregateError, 'errors', {
      get() {
        throw new Error('connector token leaked while reading errors')
      },
      configurable: true,
    })

    expect(() => mapAdminManualCompletionReconcileServiceError(aggregateError)).not.toThrow()
    expect(() => mapAdminManualHealthRefreshServiceError(aggregateError)).not.toThrow()

    expect(mapAdminManualCompletionReconcileServiceError(aggregateError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError(aggregateError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
  })

  test('falls back safely when nested cause access throws', () => {
    const rootError = new Error('unknown wrapper')

    Object.defineProperty(rootError, 'cause', {
      get() {
        throw new Error('credentials=secret should not leak')
      },
      configurable: true,
    })

    expect(() => mapAdminManualCompletionReconcileServiceError(rootError)).not.toThrow()
    expect(() => mapAdminManualHealthRefreshServiceError(rootError)).not.toThrow()

    expect(mapAdminManualCompletionReconcileServiceError(rootError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
    expect(mapAdminManualHealthRefreshServiceError(rootError)).toEqual({
      status: 502,
      error: 'supplier_connector_operation_failed',
    })
  })

  test('returns frozen mapping results', () => {
    expect(Object.isFrozen(mapAdminManualCompletionReconcileServiceError(new Error('raw sidecar body')))).toBe(true)
    expect(Object.isFrozen(mapAdminManualHealthRefreshServiceError(new Error('raw sidecar body')))).toBe(true)
  })
})
