'use client'

import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

type Provider = 'openai' | 'anthropic' | 'gemini'

export interface ConnectedAccount {
  id: string
  provider: string
  accountLabel: string
  status: string
}

interface AddAccountDrawerProps {
  open: boolean
  onClose: () => void
  onConnect: (account: ConnectedAccount) => void
}

interface ProviderOption {
  id: Provider
  label: string
  hint: string
}

const PROVIDER_OPTIONS: readonly ProviderOption[] = [
  { id: 'openai', label: 'ChatGPT / Codex', hint: 'OpenAI subscription via OAuth' },
  { id: 'anthropic', label: 'Claude', hint: 'Anthropic subscription via OAuth' },
  { id: 'gemini', label: 'Gemini', hint: 'Google Gemini subscription via OAuth' },
]

type Phase = 'select' | 'starting' | 'authorizing' | 'completing'
type CompletionSource = 'manual' | 'auto'

const AUTO_COMPLETE_INTERVAL_MS = 5000
const AUTO_COMPLETE_TIMEOUT_MS = 2 * 60 * 1000

const START_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  unauthenticated: 'Please sign in again before connecting an account.',
  supplier_role_required: 'Your account is not enabled for selling. Contact support to become a supplier.',
  supplier_user_not_authorized: 'Your supplier access is not active yet.',
  invalid_request: 'Could not start the connection. Please try again.',
  supplier_connector_unavailable: 'The connection service is temporarily unavailable. Try again shortly.',
}

const COMPLETE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  connection_not_completed: 'Authorization is not finished yet. Complete sign-in in the provider tab.',
  connection_session_not_found: 'This connection attempt expired. Please start again.',
}

function messageForError(code: unknown, table: Readonly<Record<string, string>>, fallback: string): string {
  return typeof code === 'string' && table[code] ? table[code] : fallback
}

export function AddAccountDrawer({ open, onClose, onConnect }: AddAccountDrawerProps) {
  const [provider, setProvider] = useState<Provider>('openai')
  const [phase, setPhase] = useState<Phase>('select')
  const [connectorSessionRef, setConnectorSessionRef] = useState('')
  const [authorizationUrl, setAuthorizationUrl] = useState('')
  const [error, setError] = useState('')
  const autoCompleteStartedAtRef = useRef<number | null>(null)
  const isAutoCompletingRef = useRef(false)

  useEffect(() => {
    if (!open || phase !== 'authorizing' || !connectorSessionRef) {
      autoCompleteStartedAtRef.current = null
      isAutoCompletingRef.current = false
      return
    }

    autoCompleteStartedAtRef.current = Date.now()

    const timer = window.setInterval(() => {
      if (isAutoCompletingRef.current) {
        return
      }

      const startedAt = autoCompleteStartedAtRef.current
      if (startedAt !== null && Date.now() - startedAt > AUTO_COMPLETE_TIMEOUT_MS) {
        window.clearInterval(timer)
        setError('Authorization timed out. Start again and complete sign-in in the provider tab.')
        setPhase('select')
        return
      }

      isAutoCompletingRef.current = true
      void handleComplete('auto').finally(() => {
        isAutoCompletingRef.current = false
      })
    }, AUTO_COMPLETE_INTERVAL_MS)

    return () => window.clearInterval(timer)
    // handleComplete intentionally reads the latest drawer state from this render;
    // the polling lifecycle should only reset when the OAuth session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, phase, connectorSessionRef])

  if (!open) return null

  function resetState() {
    setPhase('select')
    setConnectorSessionRef('')
    setAuthorizationUrl('')
    setError('')
    autoCompleteStartedAtRef.current = null
    isAutoCompletingRef.current = false
  }

  function handleClose() {
    resetState()
    onClose()
  }

  async function handleStart() {
    setError('')
    setPhase('starting')

    try {
      const response = await fetch('/api/suppliers/connections/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider }),
      })
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>

      if (!response.ok) {
        setError(messageForError(data.error, START_ERROR_MESSAGES, 'Could not start the connection. Please try again.'))
        setPhase('select')
        return
      }

      setConnectorSessionRef(String(data.connectorSessionRef ?? ''))
      setAuthorizationUrl(String(data.authorizationUrl ?? ''))
      setPhase('authorizing')
      if (typeof data.authorizationUrl === 'string') {
        window.open(data.authorizationUrl, '_blank', 'noopener,noreferrer')
      }
    } catch {
      setError('Network error. Please check your connection and try again.')
      setPhase('select')
    }
  }

  async function handleComplete(source: CompletionSource = 'manual') {
    if (source === 'manual') {
      setError('')
      setPhase('completing')
    }

    try {
      const shouldPoll = source === 'auto' || phase === 'authorizing'
      const completeEndpoint =
        shouldPoll
          ? '/api/suppliers/connections/complete?poll=1'
          : '/api/suppliers/connections/complete'

      const response = await fetch(completeEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, connectorSessionRef }),
      })
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>

      if (shouldPoll && response.ok && data.status === 'pending') {
        if (source === 'manual') {
          setError('Still waiting for provider authorization. If you already finished login, wait a few seconds; this panel will finish automatically.')
          setPhase('authorizing')
        }
        return
      }

      if (!response.ok) {
        if (shouldPoll && data.error === 'connection_not_completed') {
          if (source === 'manual') {
            setError('Still waiting for provider authorization. If you already finished login, wait a few seconds; this panel will finish automatically.')
            setPhase('authorizing')
          }
          return
        }

        setError(messageForError(data.error, COMPLETE_ERROR_MESSAGES, 'Could not finish the connection. Please try again.'))
        setPhase(source === 'auto' ? 'select' : 'authorizing')
        return
      }

      const account = data.account as ConnectedAccount | undefined
      if (account) {
        onConnect(account)
      }
      handleClose()
    } catch {
      if (source === 'manual') {
        setError('Network error. Please check your connection and try again.')
        setPhase('authorizing')
      }
    }
  }

  const busy = phase === 'starting' || phase === 'completing'

  return (
    <>
      <div className="drawer-backdrop" onClick={handleClose} />
      <div className="drawer">
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-soft)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>Add</div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 22, color: 'var(--fg-1)' }}>
              Connect an account
            </div>
          </div>
          <button className="btn btn-ghost" style={{ padding: 6 }} onClick={handleClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div style={{ padding: 24, overflow: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="field">
            <label htmlFor="draw-provider">Provider</label>
            <select
              id="draw-provider"
              value={provider}
              disabled={phase !== 'select'}
              onChange={(e) => setProvider(e.target.value as Provider)}
            >
              {PROVIDER_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
            <span className="field-hint">
              {PROVIDER_OPTIONS.find((option) => option.id === provider)?.hint}
            </span>
          </div>

          <div style={{ background: 'var(--moonlight-50)', border: '1px solid var(--moonlight-100)', borderRadius: 12, padding: 14, display: 'flex', gap: 12 }}>
            <Icon name="shield-check" size={18} color="var(--moonlight-700)" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--moonlight-700)' }}>No passwords or API keys</div>
              <div style={{ fontSize: 13, color: 'var(--fg-2)', marginTop: 2 }}>
                You sign in directly with the provider. We never see your credentials — only a
                revocable authorization is stored.
              </div>
            </div>
          </div>

          {phase === 'authorizing' && (
            <div style={{ background: 'var(--cream-50)', border: '1px solid var(--border-soft)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--fg-1)' }}>Waiting for provider authorization</div>
              <div style={{ fontSize: 13, color: 'var(--fg-2)', lineHeight: 1.5 }}>
                A new tab opened for provider sign-in. After you authorize, this panel will finish connecting automatically.
              </div>
              {authorizationUrl && (
                <a href={authorizationUrl} target="_blank" rel="noopener noreferrer" className="section-link">
                  Reopen authorization page <Icon name="arrow-right" size={12} />
                </a>
              )}
            </div>
          )}

          {error && (
            <div role="alert" style={{ background: 'var(--surface-base)', border: '1px solid var(--border-soft)', borderRadius: 12, padding: 12, fontSize: 13, color: 'var(--money-negative, #b4232a)' }}>
              {error}
            </div>
          )}
        </div>

        <div style={{ padding: '16px 24px', borderTop: '1px solid var(--border-soft)', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-secondary" onClick={handleClose} disabled={busy}>Cancel</button>
          {phase === 'authorizing' || phase === 'completing' ? (
            <button className="btn btn-primary" onClick={() => void handleComplete()} disabled={busy}>
              <Icon name="check" size={14} /> {phase === 'completing' ? 'Finishing…' : 'Checking now'}
            </button>
          ) : (
            <button className="btn btn-primary" onClick={handleStart} disabled={busy}>
              <Icon name="check" size={14} /> {phase === 'starting' ? 'Starting…' : 'Start authorization'}
            </button>
          )}
        </div>
      </div>
    </>
  )
}
