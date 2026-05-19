'use client'

import type { CSSProperties, FormEvent } from 'react'
import { useState } from 'react'

import { WorkspaceHeader } from '../components/WorkspaceHeader'
import StatusProbes from '../status-probes'
import '../workspace.css'

const MAX_TOP_UP_USD_CENTS = 10_000_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface TopUpSuccessResponse {
  success: true
  data: Readonly<{ balanceUsdCents: number }>
}

function formatUsdCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', Object.freeze({ minimumFractionDigits: 2, maximumFractionDigits: 2 }))}`
}

function isTopUpSuccessResponse(value: unknown): value is TopUpSuccessResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { balanceUsdCents?: unknown }
  return Number.isSafeInteger(data.balanceUsdCents)
}

export default function AdminPage() {
  const [buyerUserId, setBuyerUserId] = useState('')
  const [amountUsdCents, setAmountUsdCents] = useState('')
  const [adminToken, setAdminToken] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function submitTopUp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)
    setStatus(null)

    const formData = new FormData(event.currentTarget)
    const normalizedBuyerUserId = String(formData.get('buyerUserId') ?? '').trim()
    const parsedAmount = Number(String(formData.get('amountUsdCents') ?? ''))
    const normalizedAdminToken = String(formData.get('adminToken') ?? '').trim()

    if (!UUID_PATTERN.test(normalizedBuyerUserId)) {
      setError('Enter a valid buyer user ID.')
      return
    }

    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a positive whole-cent amount.')
      return
    }

    if (parsedAmount > MAX_TOP_UP_USD_CENTS) {
      setError('Amount must be at most 10,000,000 USD cents.')
      return
    }

    setIsSubmitting(true)

    try {
      const response = await fetch('/api/admin/wallets/topup', {
        method: 'POST',
        headers: Object.freeze({
          'Content-Type': 'application/json',
          ...(normalizedAdminToken ? { Authorization: `Bearer ${normalizedAdminToken}` } : {}),
        }),
        body: JSON.stringify({ buyerUserId: normalizedBuyerUserId, amountUsdCents: parsedAmount }),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isTopUpSuccessResponse(body)) {
        setError(response.status === 404 ? 'Buyer wallet was not found.' : 'Could not top up wallet.')
        return
      }

      setStatus(`Updated balance: ${formatUsdCents(body.data.balanceUsdCents)}`)
    } catch {
      setError('Could not top up wallet.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="ws-main" style={{ '--ws-accent': '#231f20' } as CSSProperties}>
      <WorkspaceHeader name="Control Plane" caption="Platform governance" />

      <div className="ws-body">
        <StatusProbes />

        <section className="ws-card" aria-label="Buyer wallet top-up">
          <div className="ws-section-header">
            <h2 className="ws-section-title">Buyer wallet top-up</h2>
            <span className="ws-badge-soon">Live action</span>
          </div>

          <form onSubmit={submitTopUp}>
            <div className="ws-field">
              <label className="ws-label" htmlFor="buyer-user-id">Buyer user ID</label>
              <input
                id="buyer-user-id"
                name="buyerUserId"
                value={buyerUserId}
                onChange={(event) => setBuyerUserId(event.target.value)}
                placeholder="10000000-0000-0000-0000-000000000001"
              />
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="amount-usd-cents">Amount, USD cents</label>
              <input
                id="amount-usd-cents"
                name="amountUsdCents"
                inputMode="numeric"
                value={amountUsdCents}
                onChange={(event) => setAmountUsdCents(event.target.value)}
                placeholder="5000"
              />
            </div>

            <div className="ws-field">
              <label className="ws-label" htmlFor="admin-trigger-token">Admin trigger token</label>
              <input
                id="admin-trigger-token"
                name="adminToken"
                type="password"
                value={adminToken}
                onChange={(event) => setAdminToken(event.target.value)}
                placeholder="Required by the top-up API"
              />
            </div>

            {error && <div className="ws-alert ws-alert-error" role="alert">{error}</div>}
            {status && <div className="ws-alert ws-alert-success" role="status">{status}</div>}

            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Topping up…' : 'Top up wallet'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
