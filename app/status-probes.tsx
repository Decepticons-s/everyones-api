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
      state: 'checking' as ProbeState,
      httpStatus: 'Pending',
      checkedAt: '—',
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
    state: (isOk ? 'ok' : 'error') as ProbeState,
    httpStatus: `HTTP ${response.status}`,
    checkedAt,
    message: isOk ? 'Service probe passed.' : 'Probe did not return an OK response.',
  })
}

function createProbeErrorResult(probe: StatusProbe, checkedAt: string): ProbeResult {
  return Object.freeze({
    ...probe,
    state: 'error' as ProbeState,
    httpStatus: 'Unavailable',
    checkedAt,
    message: 'Service probe failed. Ask an operator to check the environment.',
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

const BADGE_LABEL: Record<ProbeState, string> = {
  ok: 'OK',
  checking: 'Checking',
  error: 'Error',
}

export default function StatusProbes() {
  const [results, setResults] = useState<readonly ProbeResult[]>(INITIAL_PROBE_RESULTS)

  useEffect(() => {
    let isActive = true

    async function refreshStatus(): Promise<void> {
      const nextResults = await Promise.all(STATUS_PROBES.map(checkProbe))
      if (isActive) setResults(Object.freeze(nextResults))
    }

    void refreshStatus()
    return () => { isActive = false }
  }, [])

  return (
    <div>
      <div className="ws-section-header">
        <h2 className="ws-section-title">Live service status</h2>
      </div>
      <div className="ws-probes-grid">
        {results.map((result) => (
          <article className="ws-probe-card" key={result.path}>
            <div className="ws-probe-header">
              <h3 className="ws-probe-name">{result.label}</h3>
              <span className={`ws-probe-badge ws-probe-badge-${result.state}`}>
                {BADGE_LABEL[result.state]}
              </span>
            </div>
            <div className="ws-probe-meta">
              <div className="ws-probe-meta-row">
                <span className="ws-probe-meta-key">Endpoint</span>
                <span className="ws-probe-meta-value">{result.path}</span>
              </div>
              <div className="ws-probe-meta-row">
                <span className="ws-probe-meta-key">HTTP</span>
                <span className="ws-probe-meta-value">{result.httpStatus}</span>
              </div>
              <div className="ws-probe-meta-row">
                <span className="ws-probe-meta-key">Checked</span>
                <span className="ws-probe-meta-value">{result.checkedAt}</span>
              </div>
            </div>
            <p className="ws-probe-message" role={result.state === 'error' ? 'alert' : 'status'}>
              {result.message}
            </p>
          </article>
        ))}
      </div>
    </div>
  )
}
