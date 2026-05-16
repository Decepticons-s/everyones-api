import { describe, expect, test } from 'vitest'

import {
  evaluateGatewayLifecycleTransition,
  type GatewayLifecycleEvent,
} from '@/modules/gateway/gateway-lifecycle-transition-guard'

describe('gateway lifecycle transition guard', () => {
  test('allows normal lifecycle progression', () => {
    const history: GatewayLifecycleEvent[] = []

    const sequence: GatewayLifecycleEvent[] = [
      'request_started',
      'routed',
      'first_token',
      'usage_received',
      'completed',
    ]

    for (const nextEvent of sequence) {
      const result = evaluateGatewayLifecycleTransition(history, nextEvent)
      expect(result).toEqual({ ok: true })
      history.push(nextEvent)
    }
  })

  test('allows upstream failure terminal path before first token', () => {
    const history: GatewayLifecycleEvent[] = ['request_started', 'routed']

    const failResult = evaluateGatewayLifecycleTransition(history, 'upstream_failed')
    expect(failResult).toEqual({ ok: true })

    const rejectedAfterTerminal = evaluateGatewayLifecycleTransition(
      [...history, 'upstream_failed'],
      'completed',
    )
    expect(rejectedAfterTerminal).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_terminal_state_reached',
    })
  })

  test('allows client aborted terminal path and rejects subsequent events', () => {
    const history: GatewayLifecycleEvent[] = ['request_started', 'routed', 'client_aborted']

    const result = evaluateGatewayLifecycleTransition(history, 'finalized')
    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_terminal_state_reached',
    })
  })

  test('rejects all non-finalized events after completed', () => {
    const history: GatewayLifecycleEvent[] = [
      'request_started',
      'routed',
      'first_token',
      'usage_received',
      'completed',
    ]

    const invalidNextEvents: GatewayLifecycleEvent[] = [
      'request_started',
      'routed',
      'first_token',
      'usage_received',
      'completed',
      'upstream_failed',
      'client_aborted',
      'retried',
    ]

    for (const nextEvent of invalidNextEvents) {
      const result = evaluateGatewayLifecycleTransition(history, nextEvent)
      expect(result).toEqual({
        ok: false,
        errorCode: 'gateway_lifecycle_terminal_state_reached',
      })
    }
  })

  test('allows retry after upstream failure before first token', () => {
    const history: GatewayLifecycleEvent[] = ['request_started', 'routed', 'upstream_failed']

    const result = evaluateGatewayLifecycleTransition(history, 'retried')
    expect(result).toEqual({ ok: true })
  })

  test('rejects non-retried events after a fresh upstream failure that follows retried', () => {
    const history: GatewayLifecycleEvent[] = [
      'request_started',
      'routed',
      'upstream_failed',
      'retried',
      'upstream_failed',
    ]

    const clientAbortedResult = evaluateGatewayLifecycleTransition(history, 'client_aborted')
    expect(clientAbortedResult).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_terminal_state_reached',
    })
  })

  test('allows retried after a fresh upstream failure that follows retried', () => {
    const history: GatewayLifecycleEvent[] = [
      'request_started',
      'routed',
      'upstream_failed',
      'retried',
      'upstream_failed',
    ]

    const result = evaluateGatewayLifecycleTransition(history, 'retried')
    expect(result).toEqual({ ok: true })
  })

  test('rejects retry after first token', () => {
    const history: GatewayLifecycleEvent[] = ['request_started', 'routed', 'first_token']

    const result = evaluateGatewayLifecycleTransition(history, 'retried')
    expect(result).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_retry_not_allowed',
    })
  })

  test('rejects repeated request_started and out-of-order events', () => {
    const duplicateStart = evaluateGatewayLifecycleTransition(['request_started'], 'request_started')
    expect(duplicateStart).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_event_already_recorded',
    })

    const skipToCompleted = evaluateGatewayLifecycleTransition(['request_started'], 'completed')
    expect(skipToCompleted).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_invalid_transition',
    })
  })

  test('accepts finalized only after completed', () => {
    const beforeCompleted = evaluateGatewayLifecycleTransition(['request_started', 'routed'], 'finalized')
    expect(beforeCompleted).toEqual({
      ok: false,
      errorCode: 'gateway_lifecycle_invalid_transition',
    })

    const afterCompleted = evaluateGatewayLifecycleTransition(
      ['request_started', 'routed', 'first_token', 'usage_received', 'completed'],
      'finalized',
    )
    expect(afterCompleted).toEqual({ ok: true })
  })

  test('returns frozen result objects', () => {
    const okResult = evaluateGatewayLifecycleTransition([], 'request_started')
    expect(Object.isFrozen(okResult)).toBe(true)

    const errorResult = evaluateGatewayLifecycleTransition([], 'completed')
    expect(Object.isFrozen(errorResult)).toBe(true)
  })
})
