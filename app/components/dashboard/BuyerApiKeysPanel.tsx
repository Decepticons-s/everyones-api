'use client'

import { useEffect, useState } from 'react'

import { Icon } from './Icon'

type BuyerApiKeyStatus = 'active' | 'revoked' | 'disabled'

interface BuyerApiKey {
  id: string
  buyerUserId: string
  keyPrefix: string
  name: string | null
  status: BuyerApiKeyStatus
  selectedTier: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

interface KeyListData {
  keys: readonly BuyerApiKey[]
}

const API_PREFIX_PATH = '/api/v1'
const CODEX_CLI_DEFAULT_MODEL = 'gpt-5.5'

function isBuyerApiKey(value: unknown): value is BuyerApiKey {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const key = value as Partial<BuyerApiKey>
  return typeof key.id === 'string'
    && typeof key.buyerUserId === 'string'
    && typeof key.keyPrefix === 'string'
    && (typeof key.name === 'string' || key.name === null)
    && (key.status === 'active' || key.status === 'revoked' || key.status === 'disabled')
    && typeof key.selectedTier === 'string'
    && typeof key.createdAt === 'string'
    && (typeof key.lastUsedAt === 'string' || key.lastUsedAt === null)
    && (typeof key.revokedAt === 'string' || key.revokedAt === null)
}

function isKeyListResponse(value: unknown): value is Readonly<{ success: true; data: KeyListData }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { keys?: unknown }
  return Array.isArray(data.keys) && data.keys.every(isBuyerApiKey)
}

function isCreateKeyResponse(value: unknown): value is Readonly<{ success: true; data: Readonly<{ key: BuyerApiKey; plaintextKey: string }> }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  const data = body.data as { key?: unknown; plaintextKey?: unknown }
  return isBuyerApiKey(data.key) && typeof data.plaintextKey === 'string'
}

function isDeleteKeyResponse(value: unknown): value is Readonly<{ success: true; data: Readonly<{ deleted: true }> }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  const body = value as { success?: unknown; data?: unknown }
  if (body.success !== true || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    return false
  }

  return (body.data as { deleted?: unknown }).deleted === true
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

function readBrowserBaseUrl(): string {
  if (typeof window === 'undefined') {
    return API_PREFIX_PATH
  }

  return `${window.location.origin}${API_PREFIX_PATH}`
}

function createClientEnvironmentSnippet(baseUrl: string, apiKey: string): string {
  return [
    `OPENAI_BASE_URL=${baseUrl}`,
    `OPENAI_API_KEY=${apiKey}`,
    '',
    `ANTHROPIC_BASE_URL=${baseUrl}`,
    `ANTHROPIC_API_KEY=${apiKey}`,
  ].join('\n')
}

function toTomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function createCodexCliConfigSnippet(baseUrl: string): string {
  return [
    `model = ${toTomlString(CODEX_CLI_DEFAULT_MODEL)}`,
    'model_provider = "everyones"',
    '',
    '[model_providers.everyones]',
    'name = "Everyones API"',
    `base_url = ${toTomlString(baseUrl)}`,
    'wire_api = "responses"',
    'env_key = "OPENAI_API_KEY"',
  ].join('\n')
}

interface BuyerApiKeysPanelProps {
  onActivity?: () => void
  onKeyCreated?: (plaintextKey: string) => void
  onKeyDeleted?: () => void
}

export function BuyerApiKeysPanel({ onActivity, onKeyCreated, onKeyDeleted }: BuyerApiKeysPanelProps = {}) {
  const [keys, setKeys] = useState<readonly BuyerApiKey[]>([])
  const [keyName, setKeyName] = useState('')
  const [baseUrl, setBaseUrl] = useState(API_PREFIX_PATH)
  const [createdPlaintextKey, setCreatedPlaintextKey] = useState<string | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function loadKeys(signal: AbortSignal): Promise<void> {
    setError(null)

    try {
      const response = await fetch('/api/buyer/api-keys', {
        headers: Object.freeze({ Accept: 'application/json' }),
        cache: 'no-store',
        signal,
      })
      const body: unknown = await response.json().catch(() => null)

      if (signal.aborted) {
        return
      }

      if (!response.ok || !isKeyListResponse(body)) {
        setKeys([])
        setError('Could not load API keys.')
        return
      }

      setKeys([...body.data.keys])
    } catch (fetchError: unknown) {
      if (signal.aborted || (fetchError instanceof DOMException && fetchError.name === 'AbortError')) {
        return
      }

      setKeys([])
      setError('Could not load API keys.')
    } finally {
      if (!signal.aborted) {
        setIsLoaded(true)
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController()

    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadKeys(controller.signal)
    setBaseUrl(readBrowserBaseUrl())

    return () => controller.abort()
  }, [])

  async function handleCreateKey(): Promise<void> {
    onActivity?.()
    setError(null)
    setStatus(null)
    setCreatedPlaintextKey(null)
    setIsCreating(true)

    try {
      const response = await fetch('/api/buyer/api-keys', {
        method: 'POST',
        headers: Object.freeze({ Accept: 'application/json', 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.freeze({ name: keyName })),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isCreateKeyResponse(body)) {
        setError('Could not create API key.')
        return
      }

      setKeys((currentKeys) => [body.data.key, ...currentKeys.filter((key) => key.id !== body.data.key.id)])
      setCreatedPlaintextKey(body.data.plaintextKey)
      onKeyCreated?.(body.data.plaintextKey)
      setKeyName('')
      setStatus('API key created and activated in the console.')
    } catch {
      setError('Could not create API key.')
    } finally {
      setIsCreating(false)
    }
  }

  async function handleDeleteKey(keyId: string): Promise<void> {
    if (!window.confirm('Permanently delete this API key? Existing external clients using it will stop working.')) {
      return
    }

    onActivity?.()
    setError(null)
    setStatus(null)
    setDeletingKeyId(keyId)

    try {
      const response = await fetch('/api/buyer/api-keys', {
        method: 'DELETE',
        headers: Object.freeze({ Accept: 'application/json', 'Content-Type': 'application/json' }),
        body: JSON.stringify(Object.freeze({ keyId })),
      })
      const body: unknown = await response.json().catch(() => null)

      if (!response.ok || !isDeleteKeyResponse(body)) {
        setError('Could not delete API key.')
        return
      }

      setKeys((currentKeys) => currentKeys.filter((key) => key.id !== keyId))
      setCreatedPlaintextKey(null)
      onKeyDeleted?.()
      setStatus('API key deleted.')
    } catch {
      setError('Could not delete API key.')
    } finally {
      setDeletingKeyId(null)
    }
  }

  async function copyCreatedKey(): Promise<void> {
    onActivity?.()
    if (!createdPlaintextKey) {
      return
    }

    try {
      await navigator.clipboard.writeText(createdPlaintextKey)
      setStatus('API key copied.')
    } catch {
      setError('Could not copy API key.')
    }
  }

  async function copyBaseUrl(): Promise<void> {
    onActivity?.()

    try {
      await navigator.clipboard.writeText(baseUrl)
      setStatus('Base URL copied.')
    } catch {
      setError('Could not copy base URL.')
    }
  }

  async function copyClientEnvironment(): Promise<void> {
    onActivity?.()
    if (!createdPlaintextKey) {
      return
    }

    try {
      await navigator.clipboard.writeText(createClientEnvironmentSnippet(baseUrl, createdPlaintextKey))
      setStatus('Client environment copied.')
    } catch {
      setError('Could not copy client environment.')
    }
  }

  async function copyCodexCliConfig(): Promise<void> {
    onActivity?.()

    try {
      await navigator.clipboard.writeText(createCodexCliConfigSnippet(baseUrl))
      setStatus('Codex config copied.')
    } catch {
      setError('Could not copy Codex config.')
    }
  }

  return (
    <section className="card" aria-label="API keys" style={{ maxWidth: 980 }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Buyer credentials</div>
      <h2 style={{ margin: '0 0 8px', fontFamily: 'var(--font-display)', fontSize: 28, color: 'var(--fg-1)' }}>API keys</h2>
      <p style={{ margin: '0 0 20px', color: 'var(--fg-2)', fontSize: 14 }}>
        Generate production buyer keys for OpenAI-compatible requests. Plaintext keys are shown once and the newest key is activated in the console automatically.
      </p>

      <div aria-label="Buyer API base URL" style={{ border: '1px solid var(--border-soft)', borderRadius: 12, padding: 14, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, color: 'var(--fg-1)', marginBottom: 6 }}>Base URL</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <code style={{ overflowWrap: 'anywhere', color: 'var(--fg-1)' }}>{baseUrl}</code>
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyBaseUrl()}>Copy base URL</button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'end', marginBottom: 16 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--fg-2)' }}>
          Key name
          <input
            value={keyName}
            onChange={(event) => {
              setKeyName(event.target.value)
              onActivity?.()
            }}
            maxLength={80}
            placeholder="Server integration"
            style={{ border: '1px solid var(--border-soft)', borderRadius: 10, padding: '10px 12px', color: 'var(--fg-1)' }}
          />
        </label>
        <button className="btn btn-primary" type="button" onClick={() => void handleCreateKey()} disabled={isCreating}>
          <Icon name="shield-check" size={14} /> {isCreating ? 'Generating…' : 'Generate key'}
        </button>
      </div>

      {createdPlaintextKey && (
        <div role="status" style={{ border: '1px solid var(--money-positive)', borderRadius: 12, padding: 14, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, color: 'var(--fg-1)', marginBottom: 6 }}>Save this key and base URL now</div>
          <div style={{ display: 'grid', gap: 10 }}>
            <div>
              <div style={{ color: 'var(--fg-2)', fontSize: 12, marginBottom: 4 }}>API key</div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
                <code style={{ overflowWrap: 'anywhere', color: 'var(--fg-1)' }}>{createdPlaintextKey}</code>
                <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyCreatedKey()}>Copy key</button>
              </div>
            </div>

            <div>
              <div style={{ color: 'var(--fg-2)', fontSize: 12, marginBottom: 4 }}>Base URL</div>
              <code style={{ overflowWrap: 'anywhere', color: 'var(--fg-1)' }}>{baseUrl}</code>
            </div>

            <div>
              <div style={{ color: 'var(--fg-2)', fontSize: 12, marginBottom: 4 }}>Client environment</div>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{createClientEnvironmentSnippet(baseUrl, createdPlaintextKey)}</pre>
            </div>

            <div>
              <div style={{ color: 'var(--fg-2)', fontSize: 12, marginBottom: 4 }}>Codex CLI config</div>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{createCodexCliConfigSnippet(baseUrl)}</pre>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyClientEnvironment()}>
                Copy client environment
              </button>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copyCodexCliConfig()}>
                Copy Codex config
              </button>
            </div>
          </div>
        </div>
      )}

      {error && <div role="alert" style={{ color: 'var(--ember-500)', fontSize: 13, marginBottom: 12 }}>{error}</div>}
      {status && <div role="status" style={{ color: 'var(--money-positive)', fontSize: 13, marginBottom: 12 }}>{status}</div>}

      {keys.length > 0 ? (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: 'var(--fg-2)', textAlign: 'left' }}>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Name</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Prefix</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Tier</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Last used</th>
                <th style={{ padding: '0 12px 10px 0', fontWeight: 600 }}>Status</th>
                <th style={{ padding: '0 0 10px 0', fontWeight: 600 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id} style={{ borderTop: '1px solid var(--border-soft)' }}>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-1)', fontWeight: 600 }}>{key.name ?? key.keyPrefix}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)', fontFamily: 'var(--font-mono)' }}>{key.keyPrefix}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{key.selectedTier}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: 'var(--fg-2)' }}>{formatDateTime(key.lastUsedAt)}</td>
                  <td style={{ padding: '12px 12px 12px 0', color: key.status === 'active' ? 'var(--money-positive)' : 'var(--fg-2)' }}>{key.status}</td>
                  <td style={{ padding: '12px 0' }}>
                    <button className="btn btn-secondary btn-sm" type="button" onClick={() => void handleDeleteKey(key.id)} disabled={deletingKeyId === key.id}>
                      {deletingKeyId === key.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ color: 'var(--fg-2)', fontSize: 13 }}>
          {isLoaded ? 'No API keys yet.' : 'Loading API keys…'}
        </div>
      )}
    </section>
  )
}
