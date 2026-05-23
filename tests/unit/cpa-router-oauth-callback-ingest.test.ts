import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'

import {
  readOAuthCallbackIngestEnv,
  runOAuthCallbackIngest,
  sanitizeOAuthCallbackIngestError,
  serializeOAuthCallbackIngestResult,
} from '../../scripts/cpa-router-oauth-callback-ingest'

interface PackageJson {
  scripts?: Record<string, string>
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageJson
}

describe('CPA router OAuth callback ingestion helper', () => {
  test('exposes an operator-only package script', () => {
    const packageJson = readPackageJson()

    expect(packageJson.scripts?.['cpa-router:ingest-oauth-callback']).toBe('tsx scripts/cpa-router-oauth-callback-ingest.ts')
  })

  test('posts a pasted callback URL to the internal CPA router without printing OAuth callback details', async () => {
    const callbackUrl = 'http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret'
    const fetchImplementation = vi.fn(async () =>
      new Response(JSON.stringify({ status: 'accepted', provider: 'openai' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const env = readOAuthCallbackIngestEnv(
      Object.freeze({
        CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'internal-cpa-token',
        CPA_ROUTER_SUPPLIER_OAUTH_CALLBACK_PROVIDER: 'openai',
      }),
      callbackUrl,
    )

    const result = await runOAuthCallbackIngest({ env, fetch: fetchImplementation })
    const serialized = serializeOAuthCallbackIngestResult(result)

    expect(fetchImplementation).toHaveBeenCalledWith(
      'http://cpa-router:8080/supplier-connections/oauth-callback',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer internal-cpa-token' }),
        body: JSON.stringify({ provider: 'openai', redirectUrl: callbackUrl }),
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      }),
    )
    expect(result).toEqual({
      status: 'accepted',
      provider: 'openai',
      nextStep: 'Run the CPA supplier management smoke complete phase with the trusted connector session reference.',
    })
    expect(serialized).not.toContain('oauth-code-secret')
    expect(serialized).not.toContain('oauth-state-secret')
    expect(serialized).not.toContain('internal-cpa-token')
    expect(serialized).not.toContain(callbackUrl)
  })

  test.each(['/auth/callback', '/callback', '/oauth2callback'])('accepts known localhost callback path %s with OAuth code and state', (path) => {
    const callbackUrl = `http://localhost:1455${path}?code=oauth-code-secret&state=oauth-state-secret`

    const env = readOAuthCallbackIngestEnv(
      Object.freeze({
        CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
        CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'internal-cpa-token',
      }),
      callbackUrl,
    )

    expect(env.callbackUrl).toBe(callbackUrl)
  })

  test.each([
    'http://localhost:1455/auth/callback#access_token=oauth-token-secret',
    'http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret#access_token=oauth-token-secret',
    'http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret#',
    'http://localhost:1455/anything?code=oauth-code-secret&state=oauth-state-secret',
    'http://localhost:1455/auth/callback?state=oauth-state-secret',
    'http://localhost:1455/auth/callback?code=oauth-code-secret',
    'http://localhost:1455/auth/callback?code=&state=oauth-state-secret',
    'http://localhost:1455/auth/callback?code=oauth-code-secret&state=',
  ])('rejects malformed localhost callback URL %s', (callbackUrl) => {
    expect(() =>
      readOAuthCallbackIngestEnv(
        Object.freeze({
          CPA_ROUTER_BASE_URL: 'http://cpa-router:8080',
          CPA_ROUTER_INTERNAL_BEARER_TOKEN: 'internal-cpa-token',
        }),
        callbackUrl,
      ),
    ).toThrow('CPA OAuth callback ingestion callback URL must be a localhost OAuth redirect URL.')
  })

  test('fails closed for missing internal runtime configuration before reading callback data', () => {
    expect(() => readOAuthCallbackIngestEnv(Object.freeze({}), 'http://localhost:1455/auth/callback?code=oauth-code-secret&state=state-1')).toThrow(
      'CPA OAuth callback ingestion requires CPA_ROUTER_BASE_URL and CPA_ROUTER_INTERNAL_BEARER_TOKEN.',
    )
  })

  test('sanitizes callback ingestion failures before operator output', () => {
    const sanitized = sanitizeOAuthCallbackIngestError(
      new Error(
        'Bearer internal-cpa-token failed with code=oauth-code-secret authFile=/var/lib/everyones-cpa/auth/openai.json connectorAccountRef=account-ref encryptedCredentialRef=kms://credential-ref',
      ),
    )

    expect(sanitized.message).toBe(
      'CPA OAuth callback ingestion failed after prerequisites were accepted. Sensitive callback and credential details were suppressed; check the internal CPA router OAuth state before retrying.',
    )
    expect(sanitized.message).not.toContain('oauth-code-secret')
    expect(sanitized.message).not.toContain('/var/lib/everyones-cpa/auth/openai.json')
    expect(sanitized.message).not.toContain('account-ref')
    expect(sanitized.message).not.toContain('kms://credential-ref')
  })
})
