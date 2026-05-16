'use client'

import { useEffect, useState } from 'react'

type ProbeState = 'checking' | 'ok' | 'error'

type StatusProbe = Readonly<{
  label: string
  path: string
}>

type ProbeResult = Readonly<{
  label: string
  path: string
  state: ProbeState
  httpStatus: string
  checkedAt: string
  message: string
}>

const STATUS_PROBES: ReadonlyArray<StatusProbe> = Object.freeze([
  Object.freeze({ label: 'Health', path: '/api/health' }),
  Object.freeze({ label: 'Readiness', path: '/api/ready' }),
])

const INITIAL_PROBE_RESULTS: ReadonlyArray<ProbeResult> = Object.freeze(
  STATUS_PROBES.map((probe) =>
    Object.freeze({
      ...probe,
      state: 'checking',
      httpStatus: 'Pending',
      checkedAt: 'Not checked yet',
      message: 'Checking service status…',
    }),
  ),
)

function formatCheckedAt(date: Readonly<Date>): string {
  return date.toLocaleTimeString([], Object.freeze({ hour: '2-digit', minute: '2-digit', second: '2-digit' }))
}

function createResult(probe: StatusProbe, response: Response, checkedAt: string): ProbeResult {
  const isOk = response.ok

  return Object.freeze({
    ...probe,
    state: isOk ? 'ok' : 'error',
    httpStatus: `HTTP ${response.status}`,
    checkedAt,
    message: isOk ? 'Service probe passed.' : 'Service probe did not return an OK response.',
  })
}

function createProbeErrorResult(probe: StatusProbe, checkedAt: string): ProbeResult {
  return Object.freeze({
    ...probe,
    state: 'error',
    httpStatus: 'Unavailable',
    checkedAt,
    message: 'Service probe failed. Try again or ask an operator to check the environment.',
  })
}

async function checkProbe(probe: StatusProbe): Promise<ProbeResult> {
  const checkedAt = formatCheckedAt(new Date())

  try {
    const response = await fetch(probe.path, {
      method: 'GET',
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
    })

    return createResult(probe, response, checkedAt)
  } catch {
    return createProbeErrorResult(probe, checkedAt)
  }
}

export default function StatusProbes() {
  const [results, setResults] = useState<readonly ProbeResult[]>(INITIAL_PROBE_RESULTS)

  useEffect(() => {
    let isActive = true

    async function refreshStatus(): Promise<void> {
      const nextResults = await Promise.all(STATUS_PROBES.map(checkProbe))
      if (isActive) {
        setResults(Object.freeze(nextResults))
      }
    }

    void refreshStatus()

    return () => {
      isActive = false
    }
  }, [])

  return (
    <section aria-labelledby="live-service-status-heading" className="console-panel">
      <h2 id="live-service-status-heading">Live service status</h2>
      <div className="status-grid">
        {results.map((result) => (
          <article className="status-card" key={result.path}>
            <div className="status-card-header">
              <h3>{result.label}</h3>
              <span className={`status-badge status-badge-${result.state}`}>{result.state === 'ok' ? 'OK' : result.state === 'checking' ? 'Checking' : 'Needs attention'}</span>
            </div>
            <dl>
              <dt>Endpoint</dt>
              <dd>{result.path}</dd>
              <dt>HTTP status</dt>
              <dd>{result.httpStatus}</dd>
              <dt>Latest checked</dt>
              <dd>{result.checkedAt}</dd>
            </dl>
            <p role={result.state === 'error' ? 'alert' : 'status'}>{result.message}</p>
          </article>
        ))}
      </div>
      <p>Readiness details are intentionally summarized to keep internal checks private.</p>
    </section>
  )
}
