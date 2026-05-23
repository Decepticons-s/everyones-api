import { describe, expect, test } from 'vitest'

import {
  assertPublicSidecarPath,
  assertSafeConnectorAuthorizationUrl,
  redactConnectorSecrets,
  scrubSafeConnectorMessage,
  type ConnectorAuthorizationUrlPolicy,
} from '@/modules/connector/connector-safety'

function createAuthorizationUrlPolicy(entries: ConnectorAuthorizationUrlPolicy['allowedEntries']): ConnectorAuthorizationUrlPolicy {
  return Object.freeze({ allowedEntries: Object.freeze([...entries]) })
}

describe('connector safety', () => {
  test('redacts raw connector secrets recursively without mutating input', () => {
    const metadata = Object.freeze({
      requestId: 'request-1',
      accessToken: 'raw-access-token',
      nested: Object.freeze({ refreshToken: 'raw-refresh-token', account: 'safe-label' }),
      headers: Object.freeze({ authorization: 'Bearer raw-token', cookie: 'session=raw-cookie' }),
    })

    const redacted = redactConnectorSecrets(metadata)

    expect(redacted).toEqual({
      requestId: 'request-1',
      accessToken: '[redacted]',
      nested: { refreshToken: '[redacted]', account: 'safe-label' },
      headers: { authorization: '[redacted]', cookie: '[redacted]' },
    })
    expect(metadata.nested.refreshToken).toBe('raw-refresh-token')
  })

  test('redacts secret arrays and unsupported metadata values', () => {
    expect(redactConnectorSecrets([{ apiKey: 'raw-api-key' }, undefined])).toEqual([{ apiKey: '[redacted]' }, null])
  })

  test('redacts api key aliases consistently', () => {
    expect(redactConnectorSecrets({ api_key: 'raw-api-key', 'x-api-key': 'raw-header-key' })).toEqual({
      api_key: '[redacted]',
      'x-api-key': '[redacted]',
    })
  })

  test('redacts set-cookie aliases in structured metadata objects', () => {
    expect(
      redactConnectorSecrets({
        headers: {
          'set-cookie': 'fake_cookie_sentinel_struct_dash',
          setCookie: 'fake_cookie_sentinel_struct_camel',
          setcookie: 'fake_cookie_sentinel_struct_lower',
          setcookieCount: 'safe-counter',
        },
      }),
    ).toEqual({
      headers: {
        'set-cookie': '[redacted]',
        setCookie: '[redacted]',
        setcookie: '[redacted]',
        setcookieCount: 'safe-counter',
      },
    })
  })

  test('redacts targeted connector secret aliases without broad key matching', () => {
    expect(
      redactConnectorSecrets({
        authorizationHeader: 'Bearer raw-token',
        clientSecret: 'raw-client-secret',
        client_secret: 'raw-client-secret-snake',
        'client-secret': 'raw-client-secret-hyphen',
        access_token: 'raw-access-token',
        refresh_token: 'raw-refresh-token-snake',
        'refresh-token': 'raw-refresh-token-hyphen',
        idToken: 'raw-id-token',
        id_token: 'raw-id-token-snake',
        'id-token': 'raw-id-token-hyphen',
        tokenizationStatus: 'safe-value',
      }),
    ).toEqual({
      authorizationHeader: '[redacted]',
      clientSecret: '[redacted]',
      client_secret: '[redacted]',
      'client-secret': '[redacted]',
      access_token: '[redacted]',
      refresh_token: '[redacted]',
      'refresh-token': '[redacted]',
      idToken: '[redacted]',
      id_token: '[redacted]',
      'id-token': '[redacted]',
      tokenizationStatus: 'safe-value',
    })
  })

  test('redacts connector-private aliases in nested objects and arrays', () => {
    expect(
      redactConnectorSecrets({
        connectorAccountRef: 'account-private-1',
        nested: {
          encryptedCredentialRef: 'kms://credential-private-1',
          values: [
            { credentialRef: 'credential-private-1' },
            {
              connectorSessionRef: 'session-private-1',
              completionReservationToken: 'reservation-private-1',
              completionReservedUntil: '2026-04-28T00:00:00.000Z',
            },
            {
              connector_account_ref: 'account-private-2',
              'encrypted-credential-ref': 'kms://credential-private-2',
              'credential-ref': 'credential-private-2',
              connector_session_ref: 'session-private-2',
              completion_reserved_until: '2026-04-28T00:05:00.000Z',
              'completion-reservation-token': 'reservation-private-2',
            },
            {
              'completion-reserved-until': '2026-04-28T00:10:00.000Z',
            },
          ],
        },
      }),
    ).toEqual({
      connectorAccountRef: '[redacted]',
      nested: {
        encryptedCredentialRef: '[redacted]',
        values: [
          { credentialRef: '[redacted]' },
          {
            connectorSessionRef: '[redacted]',
            completionReservationToken: '[redacted]',
            completionReservedUntil: '[redacted]',
          },
          {
            connector_account_ref: '[redacted]',
            'encrypted-credential-ref': '[redacted]',
            'credential-ref': '[redacted]',
            connector_session_ref: '[redacted]',
            completion_reserved_until: '[redacted]',
            'completion-reservation-token': '[redacted]',
          },
          {
            'completion-reserved-until': '[redacted]',
          },
        ],
      },
    })
  })

  test('keeps connector-private superset diagnostic keys visible in structured metadata', () => {
    expect(
      redactConnectorSecrets({
        connectorAccountRefCount: 2,
        encryptedCredentialRefStatus: 'ok',
        credentialRefHash: 'hash-safe',
        connectorSessionRefCount: 1,
        completionReservationTokenStatus: 'ok',
        completionReservedUntilStatus: 'ok',
        connector_account_ref_count: 2,
        encrypted_credential_ref_status: 'ok',
        credential_ref_hash: 'hash-safe',
        connector_session_ref_count: 1,
        completion_reservation_token_status: 'ok',
        completion_reserved_until_count: 3,
        'connector-account-ref-count': 2,
        'encrypted-credential-ref-status': 'ok',
        'credential-ref-hash': 'hash-safe',
        'connector-session-ref-count': 1,
        'completion-reservation-token-status': 'ok',
        'completion-reserved-until-status': 'ok',
      }),
    ).toEqual({
      connectorAccountRefCount: 2,
      encryptedCredentialRefStatus: 'ok',
      credentialRefHash: 'hash-safe',
      connectorSessionRefCount: 1,
      completionReservationTokenStatus: 'ok',
      completionReservedUntilStatus: 'ok',
      connector_account_ref_count: 2,
      encrypted_credential_ref_status: 'ok',
      credential_ref_hash: 'hash-safe',
      connector_session_ref_count: 1,
      completion_reservation_token_status: 'ok',
      completion_reserved_until_count: 3,
      'connector-account-ref-count': 2,
      'encrypted-credential-ref-status': 'ok',
      'credential-ref-hash': 'hash-safe',
      'connector-session-ref-count': 1,
      'completion-reservation-token-status': 'ok',
      'completion-reserved-until-status': 'ok',
    })
  })

  test('blocks public exposure of CLIProxyAPI management endpoints', () => {
    expect(() => assertPublicSidecarPath('/v1/chat/completions')).not.toThrow()
    expect(() => assertPublicSidecarPath('/api/management/oauth/callback')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api/management%2foauth/callback')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api%252fmanagement/oauth')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api%25252525252Fmanagement/oauth')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/API/management/oauth')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/%2fapi/management/oauth/callback')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('//api/management/oauth/callback')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/%2e%2e%2fapi%2fmanagement')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api/management/../oauth')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api/management%2f..%2foauth')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api%5cmanagement')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/dashboard/config')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/%2fdashboard/config')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/dashboard?tab=config')).toThrow('cliproxy_management_endpoint_not_public')
    expect(() => assertPublicSidecarPath('/api/management#oauth')).toThrow('cliproxy_management_endpoint_not_public')
  })

  test('allows only configured supplier connector authorization URLs', () => {
    const policy = createAuthorizationUrlPolicy(
      Object.freeze([
        Object.freeze({ protocol: 'https:' as const, hostname: ' CONNECT.EXAMPLE.COM ', pathPrefix: '/oauth' }),
        Object.freeze({ protocol: 'http:' as const, hostname: 'localhost', port: '3010', pathPrefix: '/oauth' }),
      ]),
    )

    expect(() => assertSafeConnectorAuthorizationUrl('https://connect.example.com/oauth', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('HTTPS://CONNECT.EXAMPLE.COM/oauth', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('http://localhost:3010/oauth', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('not a url', policy)).toThrow('supplier_connector_authorization_url_not_allowed')
    expect(() => assertSafeConnectorAuthorizationUrl('https://evil.example.com/oauth', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('mock://cliproxy/connect/openai', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('javascript:alert(1)', policy)).toThrow('supplier_connector_authorization_url_not_allowed')
    expect(() => assertSafeConnectorAuthorizationUrl('http://evil.example.com/oauth', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('enforces authorization URL allowlist ports and path prefixes', () => {
    const policy = createAuthorizationUrlPolicy(
      Object.freeze([
        Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', port: '8443', pathPrefix: '/oauth/callback' }),
        Object.freeze({ protocol: 'http:' as const, hostname: 'localhost', port: '9090', pathPrefix: '/auth/callback' }),
      ]),
    )

    expect(() => assertSafeConnectorAuthorizationUrl('https://connect.example.com:8443/oauth/callback/start', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('http://localhost:9090/auth/callback/start', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('https://connect.example.com/oauth/callback/start', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('https://connect.example.com:8443/oauth-other/start', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('http://localhost:9091/auth/callback/start', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('http://localhost:9090/other-callback/start', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('rejects connector authorization URLs with embedded userinfo', () => {
    const policy = createAuthorizationUrlPolicy(
      Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
    )

    expect(() => assertSafeConnectorAuthorizationUrl('https://user:pass@connect.example.com/oauth', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
    expect(() => assertSafeConnectorAuthorizationUrl('https://user@connect.example.com/oauth', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('requires configured local HTTP authorization URL entries', () => {
    const policy = createAuthorizationUrlPolicy(
      Object.freeze([Object.freeze({ protocol: 'https:' as const, hostname: 'connect.example.com', pathPrefix: '/oauth' })]),
    )

    expect(() => assertSafeConnectorAuthorizationUrl('https://connect.example.com/oauth', policy)).not.toThrow()
    expect(() => assertSafeConnectorAuthorizationUrl('http://localhost:3010/oauth', policy)).toThrow(
      'supplier_connector_authorization_url_not_allowed',
    )
  })

  test('redacts URL query secret values while preserving key names and safe params', () => {
    const message =
      'redirect=https://example.test/cb?access_token=tok_fake_123&api_key=key_fake_456&state=safe-state&scope=openid'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https://example.test/cb?access_token=[redacted]&api_key=[redacted]&state=safe-state&scope=openid',
    )
  })

  test('redacts log fragment URL secret values for token and authorization params', () => {
    const message =
      'failed callback url=https://example.test/cb?token=token_fake_123&authorization=Bearer%20auth_fake_456&trace=trace-safe'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'failed callback url=https://example.test/cb?token=[redacted]&authorization=[redacted]&trace=trace-safe',
    )
  })

  test('redacts mixed-case secret aliases in URL fragments', () => {
    const message = 'callback=https://example.test/cb#Refresh_Token=refresh_fake_123&state=safe-state'

    expect(scrubSafeConnectorMessage(message)).toBe('callback=https://example.test/cb#Refresh_Token=[redacted]&state=safe-state')
  })

  test('redacts secret pairs when query separators are URL-encoded', () => {
    const message =
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3FAccess_Token%3Dtok_fake_123%26state%3Dsafe-state%26scope%3Dopenid'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3FAccess_Token%3D[redacted]%26state%3Dsafe-state%26scope%3Dopenid',
    )
  })

  test('does not over-redact safe diagnostics with encoded separators', () => {
    const message =
      'diag=https%3A%2F%2Fexample.test%2Fcb%3FtokenizationStatus%3Dok%26reason%3Daccess_token_missing trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'diag=https%3A%2F%2Fexample.test%2Fcb%3FtokenizationStatus%3Dok%26reason%3Daccess_token_missing trace=safe-trace',
    )
  })

  test('redacts URL-percent-encoded secret alias names in encoded callback fragments', () => {
    const message =
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3F%74%6f%6b%65%6e%3Draw-secret%26state%3Dsafe-state%26scope%3Dopenid'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3F%74%6f%6b%65%6e%3D[redacted]%26state%3Dsafe-state%26scope%3Dopenid',
    )
  })

  test('redacts secret aliases when separators are encoded and alias is percent-encoded', () => {
    const message =
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3F%61%70%69%2d%6b%65%79%3Draw-api-key%26trace%3Dsafe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3F%61%70%69%2d%6b%65%79%3D[redacted]%26trace%3Dsafe-trace',
    )
  })

  test('redacts double-encoded query secret aliases and values', () => {
    const message =
      'redirect=https%253A%252F%252Fexample.test%252Fcb%253F%2574%256f%256b%2565%256e%253Dtok_fake_123%2526state%253Dsafe-state'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%253A%252F%252Fexample.test%252Fcb%253F%2574%256f%256b%2565%256e%253D[redacted]%2526state%253Dsafe-state',
    )
  })

  test('redacts double-encoded fragment secret aliases and values', () => {
    const message =
      'redirect=https%253A%252F%252Fexample.test%252Fcb%2523%2561%2563%2563%2565%2573%2573%255f%2574%256f%256b%2565%256e%253Dtok_fake_456%2526scope%253Dopenid'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%253A%252F%252Fexample.test%252Fcb%2523%2561%2563%2563%2565%2573%2573%255f%2574%256f%256b%2565%256e%253D[redacted]%2526scope%253Dopenid',
    )
  })

  test('preserves comma-delimited safe fields when redacting token values', () => {
    const message = 'connector rejected token=raw-token-value,trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe('connector rejected token=[redacted],trace=safe-trace')
  })

  test('redacts cookie header aliases in safe connector messages while preserving diagnostics', () => {
    const message =
      'Set-Cookie=fake_cookie_sentinel_1 setcookie=fake_cookie_sentinel_2 SetCookie=fake_cookie_sentinel_3 cookie=fake_cookie_sentinel_4 trace=safe-trace status=401'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'Set-Cookie=[redacted] setcookie=[redacted] SetCookie=[redacted] cookie=[redacted] trace=safe-trace status=401',
    )
  })

  test('redacts quoted cookie aliases with colon syntax and keeps safe fields', () => {
    const message =
      '{"set-cookie":"fake_cookie_sentinel_5", "SetCookie":"fake_cookie_sentinel_6", "event":"connector_error", "requestId":"req-safe-1"}'

    expect(scrubSafeConnectorMessage(message)).toBe(
      '{"set-cookie"=[redacted], "SetCookie"=[redacted], "event":"connector_error", "requestId":"req-safe-1"}',
    )
  })

  test('does not redact non-sensitive diagnostic keys that only end with cookie aliases', () => {
    const message = 'lastSetCookie=2 trace=safe-trace setcookieCount=3'

    expect(scrubSafeConnectorMessage(message)).toBe('lastSetCookie=2 trace=safe-trace setcookieCount=3')
  })

  test('redacts connector-private reference keys in raw connector messages', () => {
    const message =
      'connectorAccountRef=sidecar-account-private-1 encryptedCredentialRef=kms://credential-private-1 credentialRef=credential-private-1 trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connectorAccountRef=[redacted] encryptedCredentialRef=[redacted] credentialRef=[redacted] trace=safe-trace',
    )
  })

  test('redacts hyphenated connector-private reference aliases in plain messages', () => {
    const message =
      'connector-account-ref=sidecar-account-private-1 encrypted-credential-ref=kms://credential-private-1 credential-ref=credential-private-1 trace=safe-trace status=401'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connector-account-ref=[redacted] encrypted-credential-ref=[redacted] credential-ref=[redacted] trace=safe-trace status=401',
    )
  })

  test('redacts quoted hyphenated connector-private aliases while preserving safe diagnostics', () => {
    const message =
      '{"connector-account-ref":"sidecar-account-private-1","encrypted-credential-ref":"kms://credential-private-1","credential-ref":"credential-private-1","trace":"safe-trace","status":401}'

    expect(scrubSafeConnectorMessage(message)).toBe(
      '{"connector-account-ref"=[redacted],"encrypted-credential-ref"=[redacted],"credential-ref"=[redacted],"trace":"safe-trace","status":401}',
    )
  })

  test('does not over-redact hyphenated connector-private alias supersets in plain messages', () => {
    const message =
      'connector-account-ref-count=3 encrypted-credential-ref-status=ok credential-ref-count=2 trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connector-account-ref-count=3 encrypted-credential-ref-status=ok credential-ref-count=2 trace=safe-trace',
    )
  })

  test('does not redact prefixed hyphenated key supersets that contain secret aliases', () => {
    const message = 'internal-connector-account-ref=3 internal-encrypted-credential-ref=ok internal-credential-ref=2 trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'internal-connector-account-ref=3 internal-encrypted-credential-ref=ok internal-credential-ref=2 trace=safe-trace',
    )
  })

  test('redacts snake_case connector-private reference aliases in plain messages', () => {
    const message =
      'connector_account_ref=sidecar-account-private-1 encrypted_credential_ref=kms://credential-private-1 credential_ref=credential-private-1 trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connector_account_ref=[redacted] encrypted_credential_ref=[redacted] credential_ref=[redacted] trace=safe-trace',
    )
  })

  test('redacts snake_case connector-private aliases in encoded callback fragments', () => {
    const message =
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3Fconnector_account_ref%3Dsidecar-account-private-1%26trace%3Dsafe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3Fconnector_account_ref%3D[redacted]%26trace%3Dsafe-trace',
    )
  })

  test('redacts additional account-operation aliases in plain safe connector messages', () => {
    const message =
      'connectorSessionRef=session-private-1 completionReservationToken=reservation-private-1 completionReservedUntil=2026-04-28T00:00:00.000Z completion_reserved_until=2026-04-28T00:05:00.000Z completion-reserved-until=2026-04-28T00:10:00.000Z trace=safe-trace status=401'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connectorSessionRef=[redacted] completionReservationToken=[redacted] completionReservedUntil=[redacted] completion_reserved_until=[redacted] completion-reserved-until=[redacted] trace=safe-trace status=401',
    )
  })

  test('redacts additional account-operation aliases in encoded callback fragments', () => {
    const message =
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3Fconnector_session_ref%3Dsession-private-1%26completion-reservation-token%3Dreservation-private-1%26completionReservedUntil%3D2026-04-28T00%253A00%253A00.000Z%26completion_reserved_until%3D2026-04-28T00%253A05%253A00.000Z%26completion-reserved-until%3D2026-04-28T00%253A10%253A00.000Z%26trace%3Dsafe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%3A%2F%2Fexample.test%2Fcb%3Fconnector_session_ref%3D[redacted]%26completion-reservation-token%3D[redacted]%26completionReservedUntil%3D[redacted]%26completion_reserved_until%3D[redacted]%26completion-reserved-until%3D[redacted]%26trace%3Dsafe-trace',
    )
  })

  test('does not over-redact supersets of additional account-operation aliases', () => {
    const message =
      'connectorSessionRefCount=2 completionReservationTokenStatus=ok connector_session_ref_count=2 completion-reservation-token-status=ok trace=safe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connectorSessionRefCount=2 completionReservationTokenStatus=ok connector_session_ref_count=2 completion-reservation-token-status=ok trace=safe-trace',
    )
  })

  test('redacts double-encoded snake_case connector-private aliases', () => {
    const message =
      'redirect=https%253A%252F%252Fexample.test%252Fcb%253Fcredential_ref%253Dcredential-private-1%2526trace%253Dsafe-trace'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'redirect=https%253A%252F%252Fexample.test%252Fcb%253Fcredential_ref%253D[redacted]%2526trace%253Dsafe-trace',
    )
  })

  test('redacts quoted snake_case connector-private aliases while preserving safe diagnostics', () => {
    const message =
      '{"connector_account_ref":"sidecar-account-private-1","encrypted_credential_ref":"kms://credential-private-1","credential_ref":"credential-private-1","trace":"safe-trace","status":401}'

    expect(scrubSafeConnectorMessage(message)).toBe(
      '{"connector_account_ref"=[redacted],"encrypted_credential_ref"=[redacted],"credential_ref"=[redacted],"trace":"safe-trace","status":401}',
    )
  })

  test('redacts hyphenated secret aliases while preserving safe diagnostics', () => {
    const message =
      'connector failed client-secret=client_secret_fake refresh-token=refresh_token_fake id-token=id_token_fake trace=safe-trace status=401'

    expect(scrubSafeConnectorMessage(message)).toBe(
      'connector failed client-secret=[redacted] refresh-token=[redacted] id-token=[redacted] trace=safe-trace status=401',
    )
  })

  test('redacts quoted hyphenated secret aliases without over-redacting safe fields', () => {
    const message =
      '{"client-secret":"client_secret_fake","refresh-token":"refresh_token_fake","id-token":"id_token_fake","trace":"safe-trace","status":401}'

    expect(scrubSafeConnectorMessage(message)).toBe(
      '{"client-secret"=[redacted],"refresh-token"=[redacted],"id-token"=[redacted],"trace":"safe-trace","status":401}',
    )
  })
})
