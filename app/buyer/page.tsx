'use client'

import Link from 'next/link'
import { type CSSProperties, type FormEvent, useState } from 'react'

import '../workspace.css'

type ModelOption = Readonly<{ id: string }>

type ConsoleError = Readonly<{
  message: string
  detail?: string
}>

type ChatResult = Readonly<{
  content: string
  rawJson: unknown
}>

type DevBuyerBootstrapResult = Readonly<{
  buyerApiKey: string
  model: string
}>

type SafeErrorFieldName = 'error' | 'message' | 'type' | 'code' | 'param'
type SafeErrorDetail = Readonly<Partial<Record<SafeErrorFieldName, string>>>

const MODELS_ENDPOINT = '/api/v1/models'
const CHAT_COMPLETIONS_ENDPOINT = '/api/v1/chat/completions'
const DEV_BUYER_BOOTSTRAP_ENDPOINT = '/api/auth/dev-buyer-bootstrap'

const USAGE_PLACEHOLDERS = [
  { icon: '📊', title: 'Usage Summary', desc: 'Request counts and token usage by period' },
  { icon: '🎯', title: 'Quota Remaining', desc: 'Available quota across active contracts' },
  { icon: '💳', title: 'Wallet Balance', desc: 'Current prepaid credit balance' },
  { icon: '🧾', title: 'Top-up History', desc: 'Past balance additions and invoices' },
] as const

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Unexpected browser error.'
}

function createBearerHeaders(apiKey: string): HeadersInit {
  return { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
}

function formatRawJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafeErrorValue(value: string): boolean {
  const forbiddenPatterns = Object.freeze([
    /authorization\s*:\s*bearer/i,
    /\bsk-[a-z0-9_-]{8,}\b/i,
    /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
    /\brequest[-_ ]?id\b/i,
    /\bdiagnostics?\b/i,
    /\bstack trace\b/i,
    /\bat\s+\S+\s*\([^)]*\)/,
    /https?:\/\//i,
  ])
  return !forbiddenPatterns.some((pattern) => pattern.test(value))
}

function readStringField(
  record: Readonly<Record<string, unknown>>,
  fieldName: SafeErrorFieldName,
): string | undefined {
  const value = record[fieldName]
  return typeof value === 'string' && isSafeErrorValue(value) ? value : undefined
}

function readSafeErrorDetailField(body: unknown, fieldName: SafeErrorFieldName): string | undefined {
  if (!isPlainRecord(body)) return undefined
  const directValue = readStringField(body, fieldName)
  if (directValue) return directValue
  const errorValue = body.error
  if (!isPlainRecord(errorValue)) return undefined
  return readStringField(errorValue, fieldName)
}

function createSafeErrorDetail(body: unknown): string | undefined {
  const safeDetail: SafeErrorDetail = Object.freeze({
    error: readSafeErrorDetailField(body, 'error'),
    message: readSafeErrorDetailField(body, 'message'),
    type: readSafeErrorDetailField(body, 'type'),
    code: readSafeErrorDetailField(body, 'code'),
    param: readSafeErrorDetailField(body, 'param'),
  })
  const visibleDetail = Object.fromEntries(
    Object.entries(safeDetail).filter(([, value]) => typeof value === 'string' && value.length > 0),
  )
  return Object.keys(visibleDetail).length > 0 ? formatRawJson(visibleDetail) : undefined
}

function isModelOption(value: unknown): value is ModelOption {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return typeof (value as { id?: unknown }).id === 'string'
}

function readAssistantContent(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ''
  const choices = (value as { choices?: unknown }).choices
  if (!Array.isArray(choices)) return ''
  const firstChoice = choices[0]
  if (typeof firstChoice !== 'object' || firstChoice === null || Array.isArray(firstChoice)) return ''
  const message = (firstChoice as { message?: unknown }).message
  if (typeof message !== 'object' || message === null || Array.isArray(message)) return ''
  const content = (message as { content?: unknown }).content
  return typeof content === 'string' ? content : ''
}

function readDevBuyerBootstrapResult(value: unknown): DevBuyerBootstrapResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const buyerApiKey = (value as { buyerApiKey?: unknown }).buyerApiKey
  const model = (value as { model?: unknown }).model
  if (typeof buyerApiKey !== 'string' || typeof model !== 'string') return null
  return Object.freeze({ buyerApiKey, model })
}

async function readJsonResponse(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return Object.freeze({ error: 'Response was not valid JSON.' })
  }
}

function createHttpError(response: Response, body: unknown, fallback: string): ConsoleError {
  return Object.freeze({
    message: `${fallback} HTTP ${response.status} ${response.statusText || 'Error'}.`,
    detail: createSafeErrorDetail(body),
  })
}

function createMalformedSuccessError(message: string, body: unknown): ConsoleError {
  return Object.freeze({ message, detail: createSafeErrorDetail(body) })
}

function createMissingBootstrapTokenError(): ConsoleError {
  return Object.freeze({
    message: 'Dev key bootstrap needs the local DEV_BUYER_BOOTSTRAP_TOKEN. Ask the environment owner for the token or paste an existing buyer key.',
  })
}

function createDisabledBootstrapError(): ConsoleError {
  return Object.freeze({
    message: 'Dev key bootstrap is not enabled for this environment or the token was rejected. Enable DEV_BUYER_BOOTSTRAP_ENABLED=true with DEV_BUYER_BOOTSTRAP_TOKEN locally, or paste a buyer key manually.',
  })
}

export default function BuyerPage() {
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<readonly ModelOption[]>([])
  const [selectedModel, setSelectedModel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [devBootstrapToken, setDevBootstrapToken] = useState('')
  const [isLoadingModels, setIsLoadingModels] = useState(false)
  const [isBootstrappingKey, setIsBootstrappingKey] = useState(false)
  const [isSubmittingPrompt, setIsSubmittingPrompt] = useState(false)
  const [modelError, setModelError] = useState<ConsoleError | null>(null)
  const [bootstrapError, setBootstrapError] = useState<ConsoleError | null>(null)
  const [bootstrapMessage, setBootstrapMessage] = useState('')
  const [chatError, setChatError] = useState<ConsoleError | null>(null)
  const [chatResult, setChatResult] = useState<ChatResult | null>(null)

  async function handleBootstrapDevBuyerKey(): Promise<void> {
    const trimmedDevBootstrapToken = devBootstrapToken.trim()
    if (!trimmedDevBootstrapToken) {
      setBootstrapError(createMissingBootstrapTokenError())
      setBootstrapMessage('')
      return
    }
    setIsBootstrappingKey(true)
    setBootstrapError(null)
    setBootstrapMessage('')
    setModelError(null)
    try {
      const response = await fetch(DEV_BUYER_BOOTSTRAP_ENDPOINT, {
        method: 'POST',
        headers: Object.freeze({ Accept: 'application/json', 'x-dev-buyer-bootstrap-token': trimmedDevBootstrapToken }),
      })
      const body = await readJsonResponse(response)
      if (response.status === 404) { setBootstrapError(createDisabledBootstrapError()); return }
      if (!response.ok) { setBootstrapError(createHttpError(response, body, 'Dev key bootstrap failed.')); return }
      const result = readDevBuyerBootstrapResult(body)
      if (result === null) {
        setBootstrapError(createMalformedSuccessError('Dev key bootstrap response did not include a buyer key.', body))
        return
      }
      setApiKey(result.buyerApiKey)
      setModels(Object.freeze([Object.freeze({ id: result.model })]))
      setSelectedModel(result.model)
      setBootstrapMessage('Dev/MVP test key loaded. Use Load models to verify available models.')
    } catch (error: unknown) {
      setBootstrapError(Object.freeze({ message: `Dev key bootstrap failed. ${getErrorMessage(error)}` }))
    } finally {
      setIsBootstrappingKey(false)
    }
  }

  async function handleLoadModels(): Promise<void> {
    const trimmedApiKey = apiKey.trim()
    if (!trimmedApiKey) {
      setModelError(Object.freeze({ message: 'Enter an API key before loading models.' }))
      setModels([])
      setSelectedModel('')
      return
    }
    setIsLoadingModels(true)
    setModelError(null)
    setChatError(null)
    try {
      const response = await fetch(MODELS_ENDPOINT, { method: 'GET', headers: createBearerHeaders(trimmedApiKey) })
      const body = await readJsonResponse(response)
      if (!response.ok) {
        setModelError(createHttpError(response, body, 'Could not load models.'))
        setModels([])
        setSelectedModel('')
        return
      }
      const data = isPlainRecord(body) ? body.data : null
      if (!Array.isArray(data)) {
        setModelError(createMalformedSuccessError('Models response did not include a model list.', body))
        setModels([])
        setSelectedModel('')
        return
      }
      const nextModels = Object.freeze(data.filter(isModelOption).map((model) => Object.freeze({ id: model.id })))
      if (nextModels.length === 0) {
        setModelError(createMalformedSuccessError('No models are available for this key.', body))
        setModels([])
        setSelectedModel('')
        return
      }
      setModels(nextModels)
      setSelectedModel((currentModel) => {
        if (nextModels.some((model) => model.id === currentModel)) return currentModel
        return nextModels[0]?.id ?? ''
      })
    } catch (error: unknown) {
      setModelError(Object.freeze({ message: `Could not load models. ${getErrorMessage(error)}` }))
      setModels([])
      setSelectedModel('')
    } finally {
      setIsLoadingModels(false)
    }
  }

  async function handleSubmitPrompt(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const trimmedApiKey = apiKey.trim()
    const trimmedPrompt = prompt.trim()
    if (!trimmedApiKey) { setChatError(Object.freeze({ message: 'Enter an API key before sending a message.' })); return }
    if (!selectedModel) { setChatError(Object.freeze({ message: 'Load and select a model before sending a message.' })); return }
    if (!trimmedPrompt) { setChatError(Object.freeze({ message: 'Enter a message before submitting.' })); return }
    setIsSubmittingPrompt(true)
    setChatError(null)
    setChatResult(null)
    try {
      const response = await fetch(CHAT_COMPLETIONS_ENDPOINT, {
        method: 'POST',
        headers: { ...createBearerHeaders(trimmedApiKey), 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.freeze({
          model: selectedModel,
          stream: false,
          messages: Object.freeze([Object.freeze({ role: 'user', content: trimmedPrompt })]),
        })),
      })
      const body = await readJsonResponse(response)
      if (!response.ok) { setChatError(createHttpError(response, body, 'Chat completion failed.')); return }
      setChatResult(Object.freeze({ content: readAssistantContent(body), rawJson: body }))
    } catch (error: unknown) {
      setChatError(Object.freeze({ message: `Chat completion failed. ${getErrorMessage(error)}` }))
    } finally {
      setIsSubmittingPrompt(false)
    }
  }

  return (
    <main className="ws-main" style={{ '--ws-accent': '#3a7abf' } as CSSProperties}>
      <header className="ws-header">
        <Link href="/" className="ws-back">← Home</Link>
        <span className="ws-header-sep" aria-hidden="true" />
        <span className="ws-role-tag">Buyer</span>
        <span className="ws-header-name">API Console</span>
        <span className="ws-header-caption">OpenAI-compatible gateway</span>
      </header>

      <div className="ws-body">
        {/* Two-column: config sidebar + chat */}
        <div className="ws-two-col">

          {/* Left column: credentials, model, endpoints */}
          <div className="ws-col-stack">
            <section className="ws-card" aria-labelledby="cred-heading">
              <h2 className="ws-card-title" id="cred-heading">Credentials</h2>

              {/* Dev bootstrap */}
              <div className="ws-bootstrap-notice">
                <p className="ws-bootstrap-notice-title">Dev/MVP test key bootstrap</p>
                <p className="ws-bootstrap-notice-desc">
                  For local development only. Key stays in component state and is not persisted.
                </p>
                <div className="ws-field">
                  <label className="ws-label" htmlFor="dev-bootstrap-token">Bootstrap token</label>
                  <div className="ws-row">
                    <input
                      id="dev-bootstrap-token"
                      name="devBootstrapToken"
                      type="password"
                      autoComplete="off"
                      value={devBootstrapToken}
                      onChange={(e) => setDevBootstrapToken(e.target.value)}
                      placeholder="Paste dev token"
                    />
                    <button type="button" onClick={handleBootstrapDevBuyerKey} disabled={isBootstrappingKey}>
                      {isBootstrappingKey ? '…' : 'Bootstrap'}
                    </button>
                  </div>
                </div>
                {bootstrapMessage ? (
                  <p role="status" style={{ margin: '8px 0 0', fontSize: '12px', color: '#3a5c20' }}>
                    {bootstrapMessage}
                  </p>
                ) : null}
                {bootstrapError ? (
                  <div className="ws-alert ws-alert-error" role="alert" style={{ marginTop: '10px' }}>
                    <strong>{bootstrapError.message}</strong>
                    {bootstrapError.detail ? <pre>{bootstrapError.detail}</pre> : null}
                  </div>
                ) : null}
              </div>

              {/* API key */}
              <div className="ws-field">
                <label className="ws-label" htmlFor="buyer-api-key">Buyer API key</label>
                <div className="ws-row">
                  <input
                    id="buyer-api-key"
                    name="apiKey"
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Paste a buyer key"
                  />
                  <button type="button" onClick={handleLoadModels} disabled={isLoadingModels}>
                    {isLoadingModels ? '…' : 'Load'}
                  </button>
                </div>
                {modelError ? (
                  <div className="ws-alert ws-alert-error" role="alert">
                    <strong>{modelError.message}</strong>
                    {modelError.detail ? <pre>{modelError.detail}</pre> : null}
                  </div>
                ) : null}
              </div>
            </section>

            <section className="ws-card" aria-labelledby="model-heading">
              <h2 className="ws-card-title" id="model-heading">Model</h2>
              <div className="ws-field">
                <label className="ws-label" htmlFor="buyer-model">Selected model</label>
                <select
                  id="buyer-model"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  disabled={models.length === 0}
                >
                  {models.length === 0 ? <option value="">Load models first</option> : null}
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>{model.id}</option>
                  ))}
                </select>
              </div>
            </section>

            <section className="ws-card" aria-label="API endpoint reference">
              <h2 className="ws-card-title">Endpoints</h2>
              <div className="ws-endpoint">
                <div className="ws-endpoint-label">Models</div>
                <code className="ws-endpoint-value">{MODELS_ENDPOINT}</code>
              </div>
              <div className="ws-endpoint">
                <div className="ws-endpoint-label">Chat completions</div>
                <code className="ws-endpoint-value">{CHAT_COMPLETIONS_ENDPOINT}</code>
              </div>
              <div className="ws-endpoint">
                <div className="ws-endpoint-label">Auth header</div>
                <code className="ws-endpoint-value">Authorization: Bearer KEY</code>
              </div>
              <p style={{ margin: '14px 0 0', fontSize: '11px', color: '#8a6f4d' }}>
                Non-streaming chat completions only. Key stays in browser state.
              </p>
            </section>
          </div>

          {/* Right column: chat console */}
          <section className="ws-card" aria-labelledby="chat-heading">
            <h2 className="ws-card-title" id="chat-heading">Chat Completion</h2>
            <form className="ws-chat-form" onSubmit={handleSubmitPrompt}>
              <div className="ws-field" style={{ marginBottom: 0 }}>
                <label className="ws-label" htmlFor="buyer-prompt">Prompt</label>
                <textarea
                  id="buyer-prompt"
                  name="prompt"
                  rows={7}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask the selected model something…"
                />
              </div>
              <button type="submit" disabled={isSubmittingPrompt}>
                {isSubmittingPrompt ? 'Sending…' : 'Send non-streaming request'}
              </button>
            </form>

            {chatError ? (
              <div className="ws-alert ws-alert-error" role="alert" style={{ marginTop: '16px' }}>
                <strong>{chatError.message}</strong>
                {chatError.detail ? <pre>{chatError.detail}</pre> : null}
              </div>
            ) : null}

            {chatResult ? (
              <div className="ws-response-box" aria-label="Chat completion response">
                <div className="ws-response-label">Response</div>
                <div className="ws-response-content">
                  {chatResult.content || 'No assistant content was returned.'}
                </div>
                <div className="ws-code-block">
                  <div className="ws-response-label">Raw JSON</div>
                  <pre>{formatRawJson(chatResult.rawJson)}</pre>
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* Usage & Billing — coming soon */}
        <div>
          <div className="ws-section-header">
            <h2 className="ws-section-title">Usage &amp; Billing</h2>
            <span className="ws-badge-soon">Coming soon</span>
          </div>
          <div className="ws-placeholder-grid">
            {USAGE_PLACEHOLDERS.map(({ icon, title, desc }) => (
              <div key={title} className="ws-placeholder-card">
                <span className="ws-placeholder-icon" aria-hidden="true">{icon}</span>
                <h3 className="ws-placeholder-title">{title}</h3>
                <p className="ws-placeholder-desc">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  )
}
