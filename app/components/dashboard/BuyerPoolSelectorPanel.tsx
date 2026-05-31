'use client'

import { useEffect, useState } from 'react'

type BuyerPool = Readonly<{
  tier: string
  label: string
  inputUsdCentsPer1k: number
  outputUsdCentsPer1k: number
  availableAccountCount: number
  status: 'active' | 'idle'
}>

type BuyerWallet = Readonly<{
  balanceUsdCents: number
  selectedTier: string
}>

function isBuyerPool(value: unknown): value is BuyerPool {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const pool = value as Partial<BuyerPool>
  return typeof pool.tier === 'string'
    && typeof pool.label === 'string'
    && Number.isSafeInteger(pool.inputUsdCentsPer1k)
    && Number.isSafeInteger(pool.outputUsdCentsPer1k)
    && Number.isSafeInteger(pool.availableAccountCount)
    && (pool.status === 'active' || pool.status === 'idle')
}

function isBuyerPoolsResponse(value: unknown): value is Readonly<{ success: true; data: readonly BuyerPool[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  return body.success === true && Array.isArray(body.data) && body.data.every(isBuyerPool)
}

function isBuyerWalletResponse(value: unknown): value is Readonly<{ success: true; data: BuyerWallet }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as Partial<BuyerWallet>
  return Number.isSafeInteger(data.balanceUsdCents) && typeof data.selectedTier === 'string'
}

function isPoolSelectionResponse(value: unknown): value is Readonly<{ success: true; data: Readonly<{ selectedTier: string }> }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  return typeof (body.data as { selectedTier?: unknown }).selectedTier === 'string'
}

function formatUsdCents(value: number): string {
  return `$${(value / 100).toFixed(4)}`
}

interface BuyerPoolSelectorPanelProps {
  onActivity?: () => void
}

export function BuyerPoolSelectorPanel({ onActivity }: BuyerPoolSelectorPanelProps = {}) {
  const [pools, setPools] = useState<readonly BuyerPool[]>([])
  const [selectedTier, setSelectedTier] = useState<string | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [selectingTier, setSelectingTier] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadPools(): Promise<void> {
      setError(null)

      try {
        const [walletResponse, poolsResponse] = await Promise.all([
          fetch('/api/buyer/wallet', { headers: Object.freeze({ Accept: 'application/json' }), cache: 'no-store', signal: controller.signal }),
          fetch('/api/buyer/pools', { headers: Object.freeze({ Accept: 'application/json' }), cache: 'no-store', signal: controller.signal }),
        ])
        const walletBody: unknown = await walletResponse.json().catch(() => null)
        const poolsBody: unknown = await poolsResponse.json().catch(() => null)

        if (controller.signal.aborted) {
          return
        }

        if (walletResponse.ok && isBuyerWalletResponse(walletBody)) {
          setSelectedTier(walletBody.data.selectedTier)
        }

        if (!poolsResponse.ok || !isBuyerPoolsResponse(poolsBody)) {
          setPools([])
          setError('Could not load available pools.')
          return
        }

        setPools([...poolsBody.data])
      } catch (fetchError: unknown) {
        if (controller.signal.aborted || (fetchError instanceof DOMException && fetchError.name === 'AbortError')) {
          return
        }

        setPools([])
        setError('Could not load available pools.')
      } finally {
        if (!controller.signal.aborted) {
          setIsLoaded(true)
        }
      }
    }

    void loadPools()

    return () => controller.abort()
  }, [])

  async function handleSelectPool(tier: string): Promise<void> {
    onActivity?.()
    setError(null)
    setStatus(null)
    setSelectingTier(tier)

    try {
      const response = await fetch('/api/buyer/pool', {
        method: 'POST',
        headers: Object.freeze({ Accept: 'application/json', 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.freeze({ tier })),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isPoolSelectionResponse(body)) {
        const code = typeof body === 'object' && body !== null && !Array.isArray(body)
          ? (body as { error?: unknown }).error
          : null
        setError(code === 'buyer_api_key_required' ? 'Create an API key before selecting a pool.' : 'Could not select that pool.')
        return
      }

      setSelectedTier(body.data.selectedTier)
      setStatus(`Selected ${body.data.selectedTier} pool.`)
    } catch {
      setError('Could not select that pool.')
    } finally {
      setSelectingTier(null)
    }
  }

  return (
    <section className="card" aria-label="Buyer pool selector" style={{ maxWidth: 980 }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Routing pool</div>
      <h2 style={{ margin: '0 0 8px', fontFamily: 'var(--font-display)', fontSize: 28, color: 'var(--fg-1)' }}>Choose a pool</h2>
      <p style={{ margin: '0 0 18px', color: 'var(--fg-2)', fontSize: 14 }}>
        The active buyer key uses this pool for gateway requests.
      </p>
      <div style={{ margin: '0 0 14px', color: 'var(--fg-2)', fontSize: 13 }}>
        Current pool: <span style={{ color: 'var(--fg-1)', fontFamily: 'var(--font-mono)' }}>{selectedTier ?? 'none'}</span>
      </div>

      {error && <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13, marginBottom: 12 }}>{error}</div>}
      {status && <div role="status" style={{ color: 'var(--money-positive)', fontSize: 13, marginBottom: 12 }}>{status}</div>}

      {pools.length > 0 ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {pools.map((pool) => {
            const isSelected = selectedTier === pool.tier
            const isSelectable = pool.status === 'active' && pool.availableAccountCount > 0

            return (
              <button
                key={pool.tier}
                className={isSelected ? 'btn btn-primary' : 'btn btn-secondary'}
                type="button"
                onClick={() => void handleSelectPool(pool.tier)}
                disabled={!isSelectable || selectingTier === pool.tier}
                style={{ justifyContent: 'space-between', width: '100%', padding: '12px 14px' }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                  <span>{pool.label}</span>
                  <span style={{ fontSize: 12, opacity: 0.78 }}>
                    {pool.availableAccountCount} account{pool.availableAccountCount === 1 ? '' : 's'} · output {formatUsdCents(pool.outputUsdCentsPer1k)} / 1k
                  </span>
                </span>
                <span>{selectingTier === pool.tier ? 'Selecting...' : isSelected ? 'Selected' : pool.status}</span>
              </button>
            )
          })}
        </div>
      ) : (
        <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
          {isLoaded ? 'No pools available yet.' : 'Loading pools...'}
        </div>
      )}
    </section>
  )
}
