'use client'

import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'

import {
  ADMIN_READINESS_DEPENDENCY_STATUSES,
  ADMIN_READINESS_SIDECAR_READINESS_VALUES,
  ADMIN_READINESS_STATUSES,
  type AdminReadinessDependencyDetails,
  type AdminReadinessDetails,
} from '@/modules/admin/admin-readiness-details'

const VISUALLY_HIDDEN_STYLE = Object.freeze({
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
} satisfies CSSProperties)

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

function isAdminReadinessStatus(value: unknown): value is AdminReadinessDetails['status'] {
  return ADMIN_READINESS_STATUSES.some((status) => status === value)
}

function isAdminReadinessDependencyName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isAdminReadinessDependencyStatus(value: unknown): value is AdminReadinessDependencyDetails['status'] {
  return ADMIN_READINESS_DEPENDENCY_STATUSES.some((status) => status === value)
}

function isAdminReadinessSidecarReadiness(value: unknown): value is AdminReadinessDetails['supplierConnector']['sidecarReadiness'] {
  return ADMIN_READINESS_SIDECAR_READINESS_VALUES.some((sidecarReadiness) => sidecarReadiness === value)
}

function isAdminReadinessDependencyDetails(value: unknown): value is AdminReadinessDependencyDetails {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const dependency = value as Partial<AdminReadinessDependencyDetails>
  return isAdminReadinessDependencyName(dependency.name)
    && isAdminReadinessDependencyStatus(dependency.status)
    && isNullableString(dependency.message)
}

function isAdminReadinessDetails(value: unknown): value is AdminReadinessDetails {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const details = value as Partial<AdminReadinessDetails>
  return isAdminReadinessStatus(details.status)
    && Array.isArray(details.dependencies)
    && details.dependencies.every(isAdminReadinessDependencyDetails)
    && typeof details.supplierConnector === 'object'
    && details.supplierConnector !== null
    && !Array.isArray(details.supplierConnector)
    && isAdminReadinessSidecarReadiness(details.supplierConnector.sidecarReadiness)
}

function isAdminReadinessDetailsResponse(value: unknown): value is Readonly<{ success: true; data: AdminReadinessDetails }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && isAdminReadinessDetails(body.data)
}

export function AdminReadinessDetailsCard() {
  const [readinessDetails, setReadinessDetails] = useState<AdminReadinessDetails | null>(null)
  const [readinessDetailsLoaded, setReadinessDetailsLoaded] = useState(false)
  const [readinessDetailsError, setReadinessDetailsError] = useState<string | null>(null)

  const readinessStatusMessage = readinessDetailsError
    ? ''
    : readinessDetails
      ? `Operator readiness details loaded. Status: ${readinessDetails.status}.`
      : readinessDetailsLoaded
        ? 'No operator readiness details found.'
        : 'Loading operator readiness details.'

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/readiness-details', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminReadinessDetailsResponse(body)) {
          return Object.freeze({ details: null, error: 'Could not load operator readiness details.' })
        }

        return Object.freeze({ details: body.data, error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ details: null, error: 'Could not load operator readiness details.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setReadinessDetails(result.details)
        setReadinessDetailsError(result.error)
        setReadinessDetailsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  return (
    <section className="ws-card" aria-labelledby="operator-readiness-details-heading">
      <div className="ws-section-header">
        <h2 id="operator-readiness-details-heading" className="ws-section-title">Operator readiness details</h2>
        <span className="ws-badge-soon">Live read</span>
      </div>
      <p style={VISUALLY_HIDDEN_STYLE} role="status">{readinessStatusMessage}</p>

      <div>
        {readinessDetailsError ? (
          <div className="ws-alert ws-alert-error" role="alert">Could not load operator readiness details.</div>
        ) : readinessDetails ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Readiness status</div>
                <div style={{ color: 'var(--fg-1)', fontSize: 20, fontWeight: 700 }}>{readinessDetails.status}</div>
              </div>
              <div style={{ border: '1px solid var(--border-soft)', borderRadius: 14, padding: 14 }}>
                <div style={{ color: 'var(--fg-2)', fontSize: 12 }}>Connector sidecar</div>
                <div style={{ color: 'var(--fg-1)', fontFamily: 'var(--font-mono)', fontSize: 13 }}>{readinessDetails.supplierConnector.sidecarReadiness}</div>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <caption style={VISUALLY_HIDDEN_STYLE}>Readiness dependency statuses</caption>
                <thead>
                  <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                    <th scope="col" style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Dependency</th>
                    <th scope="col" style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Status</th>
                    <th scope="col" style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {readinessDetails.dependencies.map((dependency) => (
                    <tr key={dependency.name} style={{ borderTop: '1px solid var(--border-soft)' }}>
                      <th scope="row" style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600, textAlign: 'left' }}>{dependency.name}</th>
                      <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{dependency.status}</td>
                      <td style={{ padding: '12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{dependency.message ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
            {readinessDetailsLoaded ? 'No operator readiness details found.' : 'Loading operator readiness details…'}
          </div>
        )}
      </div>
    </section>
  )
}
