'use client'

import { type FormEvent, useState } from 'react'

type ModelOption = Readonly<{
  id: string
}>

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

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }

  return 'Unexpected browser error.'
}

function createBearerHeaders(apiKey: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  }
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

function readStringField(record: Readonly<Record<string, unknown>>, fieldName: SafeErrorFieldName): string | undefined {
  const value = record[fieldName]
  return typeof value === 'string' && isSafeErrorValue(value) ? value : undefined
}

function readSafeErrorDetailField(body: unknown, fieldName: SafeErrorFieldName): string | undefined {
  if (!isPlainRecord(body)) {
    return undefined
  }

  const directValue = readStringField(body, fieldName)
  if (directValue) {
    return directValue
  }

  const errorValue = body.error
  if (!isPlainRecord(errorValue)) {
    return undefined
  }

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
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }

  return typeof (value as { id?: unknown }).id === 'string'
}

function readAssistantContent(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ''
  }

  const choices = (value as { choices?: unknown }).choices
  if (!Array.isArray(choices)) {
    return ''
  }

  const firstChoice = choices[0]
  if (typeof firstChoice !== 'object' || firstChoice === null || Array.isArray(firstChoice)) {
    return ''
  }

  const message = (firstChoice as { message?: unknown }).message
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    return ''
  }

  const content = (message as { content?: unknown }).content
  return typeof content === 'string' ? content : ''
}

function readDevBuyerBootstrapResult(value: unknown): DevBuyerBootstrapResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }

  const buyerApiKey = (value as { buyerApiKey?: unknown }).buyerApiKey
  const model = (value as { model?: unknown }).model
  if (typeof buyerApiKey !== 'string' || typeof model !== 'string') {
    return null
  }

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
  return Object.freeze({
    message,
    detail: createSafeErrorDetail(body),
  })
}

function createMissingBootstrapTokenError(): ConsoleError {
  return Object.freeze({
    message:
      'Dev key bootstrap needs the local DEV_BUYER_BOOTSTRAP_TOKEN. Ask the environment owner for the token or paste an existing buyer key.',
  })
}

function createDisabledBootstrapError(): ConsoleError {
  return Object.freeze({
    message:
      'Dev key bootstrap is not enabled for this environment or the token was rejected. Enable DEV_BUYER_BOOTSTRAP_ENABLED=true with DEV_BUYER_BOOTSTRAP_TOKEN locally, or paste a buyer key manually.',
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
        headers: Object.freeze({
          Accept: 'application/json',
          'x-dev-buyer-bootstrap-token': trimmedDevBootstrapToken,
        }),
      })
      const body = await readJsonResponse(response)

      if (response.status === 404) {
        setBootstrapError(createDisabledBootstrapError())
        return
      }

      if (!response.ok) {
        setBootstrapError(createHttpError(response, body, 'Dev key bootstrap failed.'))
        return
      }

      const result = readDevBuyerBootstrapResult(body)
      if (result === null) {
        setBootstrapError(createMalformedSuccessError('Dev key bootstrap response did not include a buyer key.', body))
        return
      }

      setApiKey(result.buyerApiKey)
      setModels(Object.freeze([Object.freeze({ id: result.model })]))
      setSelectedModel(result.model)
      setBootstrapMessage('Dev/MVP test key loaded into this page only. Use Load models to verify available models.')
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
      const response = await fetch(MODELS_ENDPOINT, {
        method: 'GET',
        headers: createBearerHeaders(trimmedApiKey),
      })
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
        if (nextModels.some((model) => model.id === currentModel)) {
          return currentModel
        }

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

    if (!trimmedApiKey) {
      setChatError(Object.freeze({ message: 'Enter an API key before sending a message.' }))
      return
    }

    if (!selectedModel) {
      setChatError(Object.freeze({ message: 'Load and select a model before sending a message.' }))
      return
    }

    if (!trimmedPrompt) {
      setChatError(Object.freeze({ message: 'Enter a message before submitting.' }))
      return
    }

    setIsSubmittingPrompt(true)
    setChatError(null)
    setChatResult(null)

    try {
      const response = await fetch(CHAT_COMPLETIONS_ENDPOINT, {
        method: 'POST',
        headers: {
          ...createBearerHeaders(trimmedApiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          Object.freeze({
            model: selectedModel,
            stream: false,
            messages: Object.freeze([
              Object.freeze({
                role: 'user',
                content: trimmedPrompt,
              }),
            ]),
          }),
        ),
      })
      const body = await readJsonResponse(response)

      if (!response.ok) {
        setChatError(createHttpError(response, body, 'Chat completion failed.'))
        return
      }

      setChatResult(Object.freeze({ content: readAssistantContent(body), rawJson: body }))
    } catch (error: unknown) {
      setChatError(Object.freeze({ message: `Chat completion failed. ${getErrorMessage(error)}` }))
    } finally {
      setIsSubmittingPrompt(false)
    }
  }

  return (
    <main>
      <section className="shell buyer-console">
        <p className="eyebrow">Buyer</p>
        <h1>Buyer workspace</h1>
        <p>Use this local browser console to exercise the OpenAI-compatible gateway with your own buyer key.</p>

        <section aria-label="OpenAI-compatible gateway quickstart" className="console-panel">
          <h2>OpenAI-compatible gateway</h2>
          <p>
            Models endpoint: <code>{MODELS_ENDPOINT}</code>
          </p>
          <p>
            Chat endpoint: <code>{CHAT_COMPLETIONS_ENDPOINT}</code>
          </p>
          <p>
            Header: <code>Authorization: Bearer YOUR_API_KEY</code>
          </p>
          <p>Non-streaming chat completions are supported in this console.</p>
          <p>API key input stays in component state and is not saved by this page.</p>
        </section>

        <section aria-labelledby="buyer-usage-billing-heading" className="console-panel">
          <h2 id="buyer-usage-billing-heading">Usage, quota, and billing</h2>
          <p>
            Usage, quota, balance, and billing summaries need browser-safe buyer read APIs before this page can show real
            account data. This console does not fabricate metered request totals, remaining quota, wallet balance, invoices,
            or top-up history.
          </p>
          <dl>
            <dt>Available today</dt>
            <dd>Authenticated model discovery and chat completion calls are available with your buyer key.</dd>

            <dt>Missing buyer APIs</dt>
            <dd>Read-only buyer contracts for usage summary, quota remaining, wallet balance, billing ledger, and top-up history are not wired yet.</dd>

            <dt>Next action</dt>
            <dd>Define buyer-safe read endpoints before rendering usage, quota, or billing tables.</dd>
          </dl>
        </section>

        <section aria-labelledby="buyer-api-key-heading" className="console-panel">
          <h2 id="buyer-api-key-heading">1. API key and models</h2>

          <section aria-label="Dev/MVP API key bootstrap" className="notice-box">
            <h3>Dev/MVP test key bootstrap</h3>
            <p>
              For local development and MVP demos only, you can request a temporary buyer test key from the guarded dev
              bootstrap endpoint. This is not production key management and this page still keeps the key only in component
              state.
            </p>
            <label className="field-label" htmlFor="dev-bootstrap-token">
              Dev bootstrap token
            </label>
            <div className="inline-controls">
              <input
                id="dev-bootstrap-token"
                name="devBootstrapToken"
                type="password"
                autoComplete="off"
                value={devBootstrapToken}
                onChange={(event) => setDevBootstrapToken(event.target.value)}
                placeholder="Paste local dev bootstrap token"
              />
              <button type="button" onClick={handleBootstrapDevBuyerKey} disabled={isBootstrappingKey}>
                {isBootstrappingKey ? 'Bootstrapping…' : 'Bootstrap dev test key'}
              </button>
            </div>
            <p>
              If bootstrap is disabled or token-gated, paste an existing buyer key below or ask the environment owner to
              enable the local dev bootstrap settings.
            </p>
            {bootstrapMessage ? <p role="status">{bootstrapMessage}</p> : null}
            {bootstrapError ? (
              <div className="error-box" role="alert">
                <strong>{bootstrapError.message}</strong>
                {bootstrapError.detail ? <pre>{bootstrapError.detail}</pre> : null}
              </div>
            ) : null}
          </section>

          <label className="field-label" htmlFor="buyer-api-key">
            Buyer API key
          </label>
          <div className="inline-controls">
            <input
              id="buyer-api-key"
              name="apiKey"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="Paste a buyer key for this browser session"
            />
            <button type="button" onClick={handleLoadModels} disabled={isLoadingModels}>
              {isLoadingModels ? 'Loading…' : 'Load models'}
            </button>
          </div>

          {modelError ? (
            <div className="error-box" role="alert">
              <strong>{modelError.message}</strong>
              {modelError.detail ? <pre>{modelError.detail}</pre> : null}
            </div>
          ) : null}

          <label className="field-label" htmlFor="buyer-model">
            Model
          </label>
          <select
            id="buyer-model"
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
            disabled={models.length === 0}
          >
            {models.length === 0 ? <option value="">Load models to choose one</option> : null}
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.id}
              </option>
            ))}
          </select>
        </section>

        <section aria-labelledby="buyer-message-heading" className="console-panel">
          <h2 id="buyer-message-heading">2. Send a message</h2>
          <form onSubmit={handleSubmitPrompt}>
            <label className="field-label" htmlFor="buyer-prompt">
              Prompt
            </label>
            <textarea
              id="buyer-prompt"
              name="prompt"
              rows={5}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Ask the selected model something"
            />
            <button type="submit" disabled={isSubmittingPrompt}>
              {isSubmittingPrompt ? 'Sending…' : 'Send non-streaming request'}
            </button>
          </form>

          {chatError ? (
            <div className="error-box" role="alert">
              <strong>{chatError.message}</strong>
              {chatError.detail ? <pre>{chatError.detail}</pre> : null}
            </div>
          ) : null}

          {chatResult ? (
            <section aria-label="Chat completion response" className="response-box">
              <h3>Response content</h3>
              <p>{chatResult.content || 'No assistant content was returned.'}</p>
              <h3>Raw JSON</h3>
              <pre>{formatRawJson(chatResult.rawJson)}</pre>
            </section>
          ) : null}
        </section>
      </section>
    </main>
  )
}
