export const GATEWAY_LIFECYCLE_EVENTS = [
  'request_started',
  'routed',
  'first_token',
  'usage_received',
  'completed',
  'upstream_failed',
  'client_aborted',
  'retried',
  'finalized',
] as const

export type GatewayLifecycleEvent = (typeof GATEWAY_LIFECYCLE_EVENTS)[number]

type GatewayLifecycleTransitionErrorCode =
  | 'gateway_lifecycle_invalid_transition'
  | 'gateway_lifecycle_retry_not_allowed'
  | 'gateway_lifecycle_terminal_state_reached'
  | 'gateway_lifecycle_event_already_recorded'

export type GatewayLifecycleTransitionResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: GatewayLifecycleTransitionErrorCode }>

const TERMINAL_EVENTS: ReadonlySet<GatewayLifecycleEvent> = new Set(['client_aborted', 'finalized'])

const SINGLETON_EVENTS: ReadonlySet<GatewayLifecycleEvent> = new Set([
  'request_started',
  'routed',
  'first_token',
  'usage_received',
  'completed',
  'client_aborted',
  'finalized',
])

export function evaluateGatewayLifecycleTransition(
  history: ReadonlyArray<GatewayLifecycleEvent>,
  nextEvent: GatewayLifecycleEvent,
): GatewayLifecycleTransitionResult {
  if (hasTerminalState(history)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_terminal_state_reached' as const })
  }

  if (history.includes('completed') && nextEvent !== 'finalized') {
    return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_terminal_state_reached' as const })
  }

  if (SINGLETON_EVENTS.has(nextEvent) && history.includes(nextEvent)) {
    return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_event_already_recorded' as const })
  }

  const lastUpstreamFailedIndex = history.lastIndexOf('upstream_failed')
  const lastRetriedIndex = history.lastIndexOf('retried')
  const hasUnretriedUpstreamFailure =
    lastUpstreamFailedIndex !== -1 && lastUpstreamFailedIndex > lastRetriedIndex

  if (hasUnretriedUpstreamFailure && nextEvent !== 'retried') {
    return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_terminal_state_reached' as const })
  }

  if (nextEvent === 'request_started') {
    return history.length === 0
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_event_already_recorded' as const })
  }

  const started = history.includes('request_started')
  if (!started) {
    return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  if (nextEvent === 'routed') {
    return Object.freeze({ ok: true as const })
  }

  if (nextEvent === 'first_token') {
    return history.includes('routed')
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  if (nextEvent === 'usage_received') {
    return history.includes('first_token')
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  if (nextEvent === 'completed') {
    return history.includes('usage_received')
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  if (nextEvent === 'upstream_failed') {
    return history.includes('first_token')
      ? Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
      : Object.freeze({ ok: true as const })
  }

  if (nextEvent === 'client_aborted') {
    return history.includes('completed')
      ? Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
      : Object.freeze({ ok: true as const })
  }

  if (nextEvent === 'retried') {
    if (history.includes('first_token')) {
      return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_retry_not_allowed' as const })
    }

    return history.includes('upstream_failed')
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  if (nextEvent === 'finalized') {
    return history.includes('completed')
      ? Object.freeze({ ok: true as const })
      : Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
  }

  return Object.freeze({ ok: false, errorCode: 'gateway_lifecycle_invalid_transition' as const })
}

function hasTerminalState(history: ReadonlyArray<GatewayLifecycleEvent>): boolean {
  return history.some((event) => TERMINAL_EVENTS.has(event))
}
