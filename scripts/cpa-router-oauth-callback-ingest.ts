import { loadEnvConfig } from '@next/env'

import type { SupportedSupplierProvider } from '@/modules/connector/supplier-connector'

export type OAuthCallbackIngestEnv = Readonly<{
  baseUrl: string
  bearerToken: string
  provider: SupportedSupplierProvider
  callbackUrl: string
}>

export type OAuthCallbackIngestResult = Readonly<{
  status: 'accepted'
  provider: SupportedSupplierProvider
  nextStep: string
}>

type OAuthCallbackIngestDependencies = Readonly<{
  env: OAuthCallbackIngestEnv
  fetch?: typeof fetch
}>

const BASE_URL_ENV_NAME = 'CPA_ROUTER_BASE_URL'
const BEARER_TOKEN_ENV_NAME = 'CPA_ROUTER_INTERNAL_BEARER_TOKEN'
const PROVIDER_ENV_NAME = 'CPA_ROUTER_SUPPLIER_OAUTH_CALLBACK_PROVIDER'
const CALLBACK_PATH = '/supplier-connections/oauth-callback'
const MAX_CALLBACK_URL_LENGTH = 8192
const MAX_RESPONSE_BODY_BYTES = 64 * 1024
const REQUEST_TIMEOUT_MS = 10_000
const CONFIG_ERROR_MESSAGE = 'CPA OAuth callback ingestion requires CPA_ROUTER_BASE_URL and CPA_ROUTER_INTERNAL_BEARER_TOKEN.'
const CALLBACK_URL_ERROR_MESSAGE = 'CPA OAuth callback ingestion requires a localhost OAuth callback URL on stdin.'
const INVALID_PROVIDER_ERROR_MESSAGE = 'CPA OAuth callback ingestion provider must be one of openai, anthropic, gemini.'
const INVALID_CALLBACK_URL_ERROR_MESSAGE = 'CPA OAuth callback ingestion callback URL must be a localhost OAuth redirect URL.'
const GENERIC_FAILURE_MESSAGE =
  'CPA OAuth callback ingestion failed after prerequisites were accepted. Sensitive callback and credential details were suppressed; check the internal CPA router OAuth state before retrying.'
const NEXT_STEP_MESSAGE = 'Run the CPA supplier management smoke complete phase with the trusted connector session reference.'
const PROVIDERS = Object.freeze(['openai', 'anthropic', 'gemini'] as const)
const ALLOWED_CALLBACK_PATHS = Object.freeze(['/auth/callback', '/callback', '/oauth2callback'] as const)
const REQUIRED_OAUTH_QUERY_PARAMS = Object.freeze(['code', 'state'] as const)
const SAFE_ERROR_MESSAGES = Object.freeze([CONFIG_ERROR_MESSAGE, CALLBACK_URL_ERROR_MESSAGE, INVALID_PROVIDER_ERROR_MESSAGE, INVALID_CALLBACK_URL_ERROR_MESSAGE])

export function readOAuthCallbackIngestEnv(env: Readonly<Record<string, string | undefined>>, callbackUrl: string): OAuthCallbackIngestEnv {
  const baseUrl = readRequiredRuntimeValue(env[BASE_URL_ENV_NAME], env[BEARER_TOKEN_ENV_NAME])
  const bearerToken = normalizeBearerToken(env[BEARER_TOKEN_ENV_NAME] ?? '')
  const provider = parseProvider((env[PROVIDER_ENV_NAME] ?? '').trim())

  return Object.freeze({
    baseUrl,
    bearerToken,
    provider,
    callbackUrl: normalizeCallbackUrl(callbackUrl),
  })
}

export async function runOAuthCallbackIngest(dependencies: OAuthCallbackIngestDependencies): Promise<OAuthCallbackIngestResult> {
  const fetchImplementation = dependencies.fetch ?? fetch
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetchImplementation(new URL(CALLBACK_PATH, dependencies.env.baseUrl).toString(), {
      method: 'POST',
      headers: Object.freeze({
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${dependencies.env.bearerToken}`,
      }),
      body: JSON.stringify({ provider: dependencies.env.provider, redirectUrl: dependencies.env.callbackUrl }),
      redirect: 'manual',
      signal: controller.signal,
    })

    if (response.status < 200 || response.status >= 300) {
      throw new Error(GENERIC_FAILURE_MESSAGE)
    }

    assertJsonContentType(response)
    const parsedBody = parseAcceptedResponse(await readBoundedResponseBody(response), dependencies.env.provider)

    return Object.freeze({
      status: parsedBody.status,
      provider: parsedBody.provider,
      nextStep: NEXT_STEP_MESSAGE,
    })
  } catch {
    throw new Error(GENERIC_FAILURE_MESSAGE)
  } finally {
    clearTimeout(timeout)
  }
}

export function serializeOAuthCallbackIngestResult(result: OAuthCallbackIngestResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizeOAuthCallbackIngestError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (SAFE_ERROR_MESSAGES.some((safeMessage) => safeMessage === message)) {
    return new Error(message)
  }

  return new Error(GENERIC_FAILURE_MESSAGE)
}

function readRequiredRuntimeValue(rawBaseUrl: string | undefined, rawBearerToken: string | undefined): string {
  const baseUrl = (rawBaseUrl ?? '').trim()
  const bearerToken = (rawBearerToken ?? '').trim()
  if (!baseUrl || !bearerToken) {
    throw new Error(CONFIG_ERROR_MESSAGE)
  }

  return normalizeBaseUrl(baseUrl)
}

function normalizeBaseUrl(rawBaseUrl: string): string {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawBaseUrl)
  } catch {
    throw new Error(CONFIG_ERROR_MESSAGE)
  }

  if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error(CONFIG_ERROR_MESSAGE)
  }
  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error(CONFIG_ERROR_MESSAGE)
  }

  return parsedUrl.origin
}

function normalizeBearerToken(rawBearerToken: string): string {
  const bearerToken = rawBearerToken.trim()
  if (!bearerToken || bearerToken !== rawBearerToken || /[\r\n]/u.test(bearerToken)) {
    throw new Error(CONFIG_ERROR_MESSAGE)
  }

  return bearerToken
}

function parseProvider(rawProvider: string): SupportedSupplierProvider {
  if (!rawProvider) {
    return 'openai'
  }
  if (isSupportedProvider(rawProvider)) {
    return rawProvider
  }

  throw new Error(INVALID_PROVIDER_ERROR_MESSAGE)
}

function isSupportedProvider(value: string): value is SupportedSupplierProvider {
  return PROVIDERS.some((provider) => provider === value)
}

function normalizeCallbackUrl(rawCallbackUrl: string): string {
  const callbackUrl = rawCallbackUrl.trim()
  if (!callbackUrl) {
    throw new Error(CALLBACK_URL_ERROR_MESSAGE)
  }
  if (callbackUrl.length > MAX_CALLBACK_URL_LENGTH || callbackUrl.includes('#')) {
    throw new Error(INVALID_CALLBACK_URL_ERROR_MESSAGE)
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(callbackUrl)
  } catch {
    throw new Error(INVALID_CALLBACK_URL_ERROR_MESSAGE)
  }

  const hostname = parsedUrl.hostname.toLowerCase()
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
  if (parsedUrl.protocol !== 'http:' || parsedUrl.username || parsedUrl.password || !isLoopback) {
    throw new Error(INVALID_CALLBACK_URL_ERROR_MESSAGE)
  }
  if (parsedUrl.hash || !isAllowedCallbackPath(parsedUrl.pathname) || !hasRequiredOAuthQueryParams(parsedUrl.searchParams)) {
    throw new Error(INVALID_CALLBACK_URL_ERROR_MESSAGE)
  }

  return callbackUrl
}

function isAllowedCallbackPath(pathname: string): boolean {
  return ALLOWED_CALLBACK_PATHS.some((path) => path === pathname)
}

function hasRequiredOAuthQueryParams(searchParams: URLSearchParams): boolean {
  return REQUIRED_OAUTH_QUERY_PARAMS.every((paramName) => (searchParams.get(paramName) ?? '').trim().length > 0)
}

function assertJsonContentType(response: Response): void {
  const contentType = response.headers.get('content-type')?.trim().toLowerCase() ?? ''
  if (!/^application\/json(?:\s*;.*)?$/u.test(contentType)) {
    throw new Error(GENERIC_FAILURE_MESSAGE)
  }
}

async function readBoundedResponseBody(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let byteLength = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      return new TextDecoder().decode(concatChunks(chunks, byteLength))
    }

    byteLength += value.byteLength
    if (byteLength > MAX_RESPONSE_BODY_BYTES) {
      await reader.cancel()
      throw new Error(GENERIC_FAILURE_MESSAGE)
    }
    chunks.push(value)
  }
}

function concatChunks(chunks: readonly Uint8Array[], byteLength: number): Uint8Array {
  const body = new Uint8Array(byteLength)
  let offset = 0

  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }

  return body
}

function parseAcceptedResponse(rawBody: string, provider: SupportedSupplierProvider): OAuthCallbackIngestResult {
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(rawBody)
  } catch {
    throw new Error(GENERIC_FAILURE_MESSAGE)
  }

  if (!isAcceptedResponse(parsedBody) || parsedBody.provider !== provider) {
    throw new Error(GENERIC_FAILURE_MESSAGE)
  }

  return Object.freeze({ status: parsedBody.status, provider: parsedBody.provider, nextStep: NEXT_STEP_MESSAGE })
}

function isAcceptedResponse(value: unknown): value is Readonly<{ status: 'accepted'; provider: SupportedSupplierProvider }> {
  if (!value || typeof value !== 'object') {
    return false
  }
  const record = value as Record<string, unknown>
  return record.status === 'accepted' && typeof record.provider === 'string' && isSupportedProvider(record.provider)
}

function readProviderArg(args: readonly string[]): string {
  const inline = args.find((arg) => arg.startsWith('--provider='))
  if (inline) {
    return inline.slice('--provider='.length)
  }

  const providerFlagIndex = args.findIndex((arg) => arg === '--provider')
  if (providerFlagIndex < 0) {
    return ''
  }

  return args[providerFlagIndex + 1] ?? ''
}

async function readStdin(): Promise<string> {
  process.stdin.setEncoding('utf8')
  let input = ''
  for await (const chunk of process.stdin) {
    input = `${input}${chunk}`
  }
  return input
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  const providerArg = readProviderArg(process.argv.slice(2))
  const rawEnv = providerArg ? Object.freeze({ ...process.env, [PROVIDER_ENV_NAME]: providerArg }) : process.env
  const env = readOAuthCallbackIngestEnv(rawEnv, await readStdin())
  const result = await runOAuthCallbackIngest({ env })
  process.stdout.write(`${serializeOAuthCallbackIngestResult(result)}\n`)
}

if (process.argv[1]?.endsWith('cpa-router-oauth-callback-ingest.ts')) {
  main().catch((error: unknown) => {
    process.stderr.write(`${sanitizeOAuthCallbackIngestError(error).message}\n`)
    process.exit(1)
  })
}
