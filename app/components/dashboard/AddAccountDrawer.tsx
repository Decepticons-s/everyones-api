'use client'

import { useState } from 'react'
import { Icon } from './Icon'

interface ConnectedAccount {
  provider: string
  name: string
  price: string
}

interface AddAccountDrawerProps {
  open: boolean
  onClose: () => void
  onConnect: (account: ConnectedAccount) => void
}

const PROVIDERS = ['Claude Pro', 'ChatGPT Plus', 'Gemini Adv.', 'Perplexity Pro', 'Mistral Pro'] as const

export function AddAccountDrawer({ open, onClose, onConnect }: AddAccountDrawerProps) {
  const [provider, setProvider] = useState('Claude Pro')
  const [name, setName]         = useState('claude-pro-personal')
  const [token, setToken]       = useState('')
  const [price, setPrice]       = useState('0.24')

  if (!open) return null

  function handleConnect() {
    onConnect({ provider, name, price })
    onClose()
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer">
        {/* Header */}
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-soft)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>Add</div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 22, color: 'var(--fg-1)' }}>
              Connect an account
            </div>
          </div>
          <button className="btn btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 24, overflow: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="field">
            <label htmlFor="draw-provider">Provider</label>
            <select id="draw-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {PROVIDERS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>

          <div className="field">
            <label htmlFor="draw-name">Account name</label>
            <input id="draw-name" value={name} onChange={(e) => setName(e.target.value)} />
            <span className="field-hint">Only you see this. Pick something memorable.</span>
          </div>

          <div className="field">
            <label htmlFor="draw-token">API token</label>
            <input
              id="draw-token"
              type="password"
              placeholder="sk-ant-…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              style={{ fontFamily: 'var(--font-mono)' }}
            />
            <span className="field-hint">
              <Icon name="shield-check" size={12} color="var(--sage-500)" />
              Stored encrypted. Rotated automatically every 30 days.
            </span>
          </div>

          <div className="field">
            <label htmlFor="draw-price">Price per 1,000 tokens</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, color: 'var(--fg-2)' }}>¥</span>
              <input
                id="draw-price"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                style={{ fontFamily: 'var(--font-mono)', flex: 1 }}
              />
            </div>
            <span className="field-hint">Market average for Claude Pro is ¥0.20–0.30 / 1k. Lower price → more buyers.</span>
          </div>

          {/* Earnings estimate */}
          <div style={{ background: 'var(--moonlight-50)', border: '1px solid var(--moonlight-100)', borderRadius: 12, padding: 14, display: 'flex', gap: 12 }}>
            <Icon name="sparkles" size={18} color="var(--moonlight-700)" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--moonlight-700)' }}>Estimated earnings</div>
              <div style={{ fontSize: 13, color: 'var(--fg-2)', marginTop: 2 }}>
                Based on your provider and price:{' '}
                <strong className="tnum" style={{ color: 'var(--fg-1)' }}>¥38 – ¥64</strong> per week, after our 10% fee.
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding: '16px 24px', borderTop: '1px solid var(--border-soft)', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleConnect}>
            <Icon name="check" size={14} /> Connect account
          </button>
        </div>
      </div>
    </>
  )
}
