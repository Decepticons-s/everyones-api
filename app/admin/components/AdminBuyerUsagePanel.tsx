'use client'

import { useEffect, useState } from 'react'

type AdminBuyerKeyStatus = 'active' | 'revoked' | 'disabled'

interface AdminBuyerUsageView {
  buyerUserId: string
  buyerDisplayName: string
  keyId: string
  keyPrefix: string
  keyName: string | null
  keyStatus: AdminBuyerKeyStatus
  selectedTier: string
  requestCount: number
  spentUsdCents: number
  lastRequestAt: string | null
  lastUsedAt: string | null
}

interface AdminBuyerUsageMeta {
  limit: number
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return '—'
  }

  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) {
    return '—'
  }

  return date.toLocaleString('en-US', Object.freeze({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
}

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

function isAdminBuyerUsageView(value: unknown): value is AdminBuyerUsageView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const usage = value as Partial<AdminBuyerUsageView>
  return typeof usage.buyerUserId === 'string'
    && typeof usage.buyerDisplayName === 'string'
    && typeof usage.keyId === 'string'
    && typeof usage.keyPrefix === 'string'
    && isNullableString(usage.keyName)
    && (usage.keyStatus === 'active' || usage.keyStatus === 'revoked' || usage.keyStatus === 'disabled')
    && typeof usage.selectedTier === 'string'
    && Number.isSafeInteger(usage.requestCount)
    && Number.isSafeInteger(usage.spentUsdCents)
    && isNullableString(usage.lastRequestAt)
    && isNullableString(usage.lastUsedAt)
}

function isAdminBuyerUsageMeta(value: unknown): value is AdminBuyerUsageMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const meta = value as Partial<AdminBuyerUsageMeta>
  return typeof meta.limit === 'number' && Number.isSafeInteger(meta.limit) && meta.limit > 0
}

function isAdminBuyerUsageResponse(value: unknown): value is Readonly<{ success: true; data: readonly AdminBuyerUsageView[]; meta: AdminBuyerUsageMeta }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown; meta?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isAdminBuyerUsageView) && isAdminBuyerUsageMeta(body.meta)
}

export function AdminBuyerUsagePanel() {
  const [usageRows, setUsageRows] = useState<readonly AdminBuyerUsageView[]>([])
  const [usageLimit, setUsageLimit] = useState<number | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/admin/buyer-usage', {
      headers: Object.freeze({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)

        if (!response.ok || !isAdminBuyerUsageResponse(body)) {
          return Object.freeze({ usageRows: Object.freeze([]) as readonly AdminBuyerUsageView[], usageLimit: null, error: 'Could not load buyer usage.' })
        }

        return Object.freeze({ usageRows: [...body.data] as readonly AdminBuyerUsageView[], usageLimit: body.meta.limit, error: null })
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === 'AbortError') {
          return null
        }

        return Object.freeze({ usageRows: Object.freeze([]) as readonly AdminBuyerUsageView[], usageLimit: null, error: 'Could not load buyer usage.' })
      })
      .then((result) => {
        if (result === null || controller.signal.aborted) {
          return
        }

        setUsageRows(result.usageRows)
        setUsageLimit(result.usageLimit)
        setError(result.error)
        setIsLoaded(true)
      })

    return () => controller.abort()
  }, [])

  return (
    <section className="ws-card" aria-label="Buyer usage">
      <div className="ws-section-header">
        <h2 className="ws-section-title">Buyer usage</h2>
        <span className="ws-badge-soon">Live read</span>
      </div>

      {error ? (
        <div className="ws-alert ws-alert-error" role="alert">Could not load buyer usage.</div>
      ) : usageRows.length > 0 ? (
        <>
          {usageLimit !== null && <div style={{ color: 'var(--fg-2)', fontSize: 12, marginBottom: 10 }}>Showing up to {usageLimit} buyer keys.</div>}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Buyer</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Key</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Tier</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Requests</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Spend</th>
                <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Last used</th>
              </tr>
            </thead>
            <tbody>
              {usageRows.map((usage) => (
                <tr key={usage.keyId} style={{ borderTop: '1px solid var(--border-soft)' }}>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600 }}>{usage.buyerDisplayName}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>
                    <div style={{ color: 'var(--fg-1)', fontWeight: 600 }}>{usage.keyName ?? usage.keyPrefix}</div>
                    <div style={{ fontFamily: 'var(--font-mono)', marginTop: 2 }}>{usage.keyPrefix} · {usage.keyStatus}</div>
                  </td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{usage.selectedTier}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{formatCount(usage.requestCount)}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{formatUsdCents(usage.spentUsdCents)}</td>
                  <td style={{ padding: '12px 0', color: 'var(--fg-2)' }}>{formatDateTime(usage.lastUsedAt ?? usage.lastRequestAt)}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        </>
      ) : (
        <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
          {isLoaded ? 'No buyer usage found.' : 'Loading buyer usage…'}
        </div>
      )}
    </section>
  )
}
