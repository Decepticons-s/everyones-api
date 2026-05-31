import { describe, expect, test, vi } from 'vitest'

import { createBuyerApiKeyDisplayPrefix, createBuyerApiKeyMaterial } from '@/modules/buyer-keys/buyer-api-key-primitives'
import type { BuyerApiKeyRepository } from '@/modules/buyer-keys/buyer-api-key-repository'
import {
  GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE,
  createGatewayBuyerKeyDbAuthService,
} from '@/modules/gateway/gateway-buyer-key-db-auth-service'

describe('gateway buyer key db auth service', () => {
  type GatewayBuyerKeyDbAuthServiceInput = Parameters<typeof createGatewayBuyerKeyDbAuthService>[0]

  function createComposeInternalAuthMock(): ReturnType<
    typeof vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['composeInternalAuth']>>
  > {
    return vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['composeInternalAuth']>>()
  }

  function createReportAuthenticationErrorMock(): ReturnType<
    typeof vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationError']>>
  > {
    return vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationError']>>()
  }

  function createReportAuthenticationReporterFailureMock(): ReturnType<
    typeof vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationReporterFailure']>>
  > {
    return vi.fn<NonNullable<GatewayBuyerKeyDbAuthServiceInput['reportAuthenticationReporterFailure']>>()
  }

  function createRepositoryMock(): {
    repository: BuyerApiKeyRepository
    findActiveForVerificationByPrefix: ReturnType<typeof vi.fn<BuyerApiKeyRepository['findActiveForVerificationByPrefix']>>
  } {
    const findActiveForVerificationByPrefix = vi.fn<BuyerApiKeyRepository['findActiveForVerificationByPrefix']>()
    const findActiveByBuyerUserId = vi.fn<BuyerApiKeyRepository['findActiveByBuyerUserId']>()
    const createBuyerApiKey = vi.fn<BuyerApiKeyRepository['createBuyerApiKey']>()
    const listByBuyerUserId = vi.fn<BuyerApiKeyRepository['listByBuyerUserId']>()
    const revokeForBuyer = vi.fn<BuyerApiKeyRepository['revokeForBuyer']>()
    const deleteForBuyer = vi.fn<BuyerApiKeyRepository['deleteForBuyer']>()
    const updateSelectedTier = vi.fn<BuyerApiKeyRepository['updateSelectedTier']>()

    const repository: BuyerApiKeyRepository = Object.freeze({
      createBuyerApiKey,
      listByBuyerUserId,
      findActiveForVerificationByPrefix,
      findActiveByBuyerUserId,
      revokeForBuyer,
      deleteForBuyer,
      updateSelectedTier,
    })

    return { repository, findActiveForVerificationByPrefix }
  }

  test('returns frozen success for valid key, matching record, and allowed model', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockResolvedValueOnce(
      Object.freeze({
        id: 'bak_1',
        buyerUserId: 'buyer_1',
        keyPrefix: material.prefix,
        keyHash: material.hash,
        status: 'active',
        selectedTier: 'plus',
        createdAt: new Date(0).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    )

    const service = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository: repository })

    const result = await service.authenticate({
      presentedKey: material.plaintextKey,
      model: 'gpt-5.3-codex',
    })

    expect(findActiveForVerificationByPrefix).toHaveBeenCalledWith(createBuyerApiKeyDisplayPrefix(material.plaintextKey))
    expect(result).toEqual(
      Object.freeze({ ok: true, model: 'gpt-5.3-codex', buyerApiKeyId: 'bak_1', buyerUserId: 'buyer_1', selectedTier: 'plus' }),
    )
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns frozen generic rejection for repository miss with valid-looking key', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()
    findActiveForVerificationByPrefix.mockResolvedValueOnce(null)

    const service = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository: repository })

    const result = await service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })

    expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('rejects malformed top-level request input and does not call repository, composer, or reporters', async () => {
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()
    const composeInternalAuth = createComposeInternalAuthMock()
    const reportAuthenticationError = createReportAuthenticationErrorMock()
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      composeInternalAuth,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
    })

    const malformedRequests: ReadonlyArray<unknown> = Object.freeze([undefined, null, 123, 'not-an-object', true])

    for (const malformedRequest of malformedRequests) {
      const result = await service.authenticate(malformedRequest)

      expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
      expect(Object.isFrozen(result)).toBe(true)
    }

    expect(findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(composeInternalAuth).not.toHaveBeenCalled()
    expect(reportAuthenticationError).not.toHaveBeenCalled()
    expect(reportAuthenticationReporterFailure).not.toHaveBeenCalled()
  })

  test('rejects early when model is not a non-empty trimmed string and does not hit repository', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()
    const service = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository: repository })

    const result = await service.authenticate({ presentedKey: material.plaintextKey, model: '  ' })

    expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
    expect(findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('returns generic rejection for hash mismatch', async () => {
    const material = await createBuyerApiKeyMaterial()
    const other = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockResolvedValueOnce(
      Object.freeze({
        id: 'bak_2',
        buyerUserId: 'buyer_2',
        keyPrefix: material.prefix,
        keyHash: other.hash,
        status: 'active',
        selectedTier: 'plus',
        createdAt: new Date(0).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    )

    const service = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository: repository })

    await expect(service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })).resolves.toEqual(
      Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }),
    )
  })

  test('returns success for any valid model name (model passes through)', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockResolvedValueOnce(
      Object.freeze({
        id: 'bak_3',
        buyerUserId: 'buyer_3',
        keyPrefix: material.prefix,
        keyHash: material.hash,
        status: 'active',
        selectedTier: 'plus',
        createdAt: new Date(0).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    )

    const service = createGatewayBuyerKeyDbAuthService({ buyerApiKeyRepository: repository })

    await expect(service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-4o' })).resolves.toEqual(
      Object.freeze({ ok: true, model: 'gpt-4o', buyerApiKeyId: 'bak_3', buyerUserId: 'buyer_3', selectedTier: 'plus' }),
    )
  })

  test('fails closed when repository throws and reports fixed internal diagnostic code only', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockRejectedValueOnce(new Error('db exploded with sensitive details'))
    const reportAuthenticationError = createReportAuthenticationErrorMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
    })

    const result = await service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })

    expect(result).toEqual(
      Object.freeze({
        ok: false,
        errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE,
      }),
    )

    expect(reportAuthenticationError).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationError).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_buyer_key_db_lookup_failed' }),
      Object.freeze({ code: 'gateway_buyer_key_db_lookup_failed' }),
    )

    expect(result).not.toHaveProperty('diagnosticCode')
    expect(result).not.toHaveProperty('presentedKey')
    expect(result).not.toHaveProperty('storedHash')
    expect(result).not.toHaveProperty('message')
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('fails closed when reporter throws during db failure, returns generic rejection, and triggers fallback reporter', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockRejectedValueOnce(new Error('db exploded with sensitive details'))
    const reportAuthenticationError = createReportAuthenticationErrorMock()
    reportAuthenticationError.mockImplementationOnce(() => {
      throw new Error('reporter failed')
    })
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
    })

    await expect(service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })).resolves.toEqual(
      Object.freeze({
        ok: false,
        errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE,
      }),
    )

    expect(reportAuthenticationReporterFailure).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationReporterFailure).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_buyer_key_db_lookup_failed' }),
      Object.freeze({ code: 'gateway_buyer_key_db_lookup_failed' }),
    )
  })

  test('fails closed when internal auth composer throws and reports fixed internal diagnostic code only', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockResolvedValueOnce(
      Object.freeze({
        id: 'bak_4',
        buyerUserId: 'buyer_4',
        keyPrefix: material.prefix,
        keyHash: material.hash,
        status: 'active',
        selectedTier: 'plus',
        createdAt: new Date(0).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    )

    const reportAuthenticationError = createReportAuthenticationErrorMock()
    const composeInternalAuth = createComposeInternalAuthMock()
    composeInternalAuth.mockRejectedValueOnce(new Error('internal auth failed with sensitive detail'))

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
      composeInternalAuth,
    })

    const result = await service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })

    expect(result).toEqual(
      Object.freeze({
        ok: false,
        errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE,
      }),
    )

    expect(reportAuthenticationError).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationError).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_buyer_key_internal_auth_failed' }),
      Object.freeze({ code: 'gateway_buyer_key_internal_auth_failed' }),
    )

    expect(result).not.toHaveProperty('diagnosticCode')
    expect(result).not.toHaveProperty('presentedKey')
    expect(result).not.toHaveProperty('storedHash')
    expect(result).not.toHaveProperty('message')
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('fails closed when reporter throws during internal composer failure, returns generic rejection, and triggers fallback reporter', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockResolvedValueOnce(
      Object.freeze({
        id: 'bak_5',
        buyerUserId: 'buyer_5',
        keyPrefix: material.prefix,
        keyHash: material.hash,
        status: 'active',
        selectedTier: 'plus',
        createdAt: new Date(0).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }),
    )

    const reportAuthenticationError = createReportAuthenticationErrorMock()
    reportAuthenticationError.mockImplementationOnce(() => {
      throw new Error('reporter failed')
    })
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
      composeInternalAuth: createComposeInternalAuthMock().mockRejectedValueOnce(
        new Error('internal auth failed with sensitive detail'),
      ),
    })

    await expect(service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })).resolves.toEqual(
      Object.freeze({
        ok: false,
        errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE,
      }),
    )

    expect(reportAuthenticationReporterFailure).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationReporterFailure).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_buyer_key_internal_auth_failed' }),
      Object.freeze({ code: 'gateway_buyer_key_internal_auth_failed' }),
    )
  })

  test('rejects hostile request getters without calling repository, composer, or reporters', async () => {
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()
    const composeInternalAuth = createComposeInternalAuthMock()
    const reportAuthenticationError = createReportAuthenticationErrorMock()
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()

    const hostileRequest = Object.create(null)
    Object.defineProperty(hostileRequest, 'presentedKey', {
      enumerable: true,
      get: () => {
        throw new Error('hostile getter for key')
      },
    })
    Object.defineProperty(hostileRequest, 'model', {
      enumerable: true,
      get: () => {
        throw new Error('hostile getter for model')
      },
    })

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      composeInternalAuth,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
    })

    const result = await service.authenticate(hostileRequest)

    expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
    expect(Object.isFrozen(result)).toBe(true)
    expect(findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(composeInternalAuth).not.toHaveBeenCalled()
    expect(reportAuthenticationError).not.toHaveBeenCalled()
    expect(reportAuthenticationReporterFailure).not.toHaveBeenCalled()
  })

  test('rejects invalid presentedKey boundary inputs and does not call repository, composer, or reporters', async () => {
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()
    const composeInternalAuth = createComposeInternalAuthMock()
    const reportAuthenticationError = createReportAuthenticationErrorMock()
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      composeInternalAuth,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
    })

    const tooLongPresentedKey = `eak_${'a'.repeat(513)}`
    const invalidPresentedKeys: ReadonlyArray<unknown> = Object.freeze([
      '',
      '   ',
      123,
      'bad_xxx',
      tooLongPresentedKey,
      "eak_bad'quote",
      'eak_bad space',
      'eak_bad;semicolon',
      'eak_bad\ncontrol',
    ])

    for (const presentedKey of invalidPresentedKeys) {
      const result = await service.authenticate({ presentedKey, model: 'gpt-5.3-codex' })
      expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
      expect(Object.isFrozen(result)).toBe(true)
    }

    expect(findActiveForVerificationByPrefix).not.toHaveBeenCalled()
    expect(composeInternalAuth).not.toHaveBeenCalled()
    expect(reportAuthenticationError).not.toHaveBeenCalled()
    expect(reportAuthenticationReporterFailure).not.toHaveBeenCalled()
  })

  test('fails closed when fallback reporter also throws and still returns frozen generic rejection without extra fields', async () => {
    const material = await createBuyerApiKeyMaterial()
    const { repository, findActiveForVerificationByPrefix } = createRepositoryMock()

    findActiveForVerificationByPrefix.mockRejectedValueOnce(new Error('db exploded with sensitive details'))
    const reportAuthenticationError = createReportAuthenticationErrorMock()
    reportAuthenticationError.mockImplementationOnce(() => {
      throw new Error('primary reporter failed')
    })
    const reportAuthenticationReporterFailure = createReportAuthenticationReporterFailureMock()
    reportAuthenticationReporterFailure.mockImplementationOnce(() => {
      throw new Error('fallback reporter failed')
    })

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
      reportAuthenticationReporterFailure,
    })

    const result = await service.authenticate({ presentedKey: material.plaintextKey, model: 'gpt-5.3-codex' })

    expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
    expect(reportAuthenticationError).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationReporterFailure).toHaveBeenCalledTimes(1)
    expect(result).not.toHaveProperty('diagnosticCode')
    expect(result).not.toHaveProperty('presentedKey')
    expect(result).not.toHaveProperty('storedHash')
    expect(result).not.toHaveProperty('message')
    expect(Object.isFrozen(result)).toBe(true)
  })

  test('fails closed when prefix derivation throws, returns generic rejection, and reports fixed internal diagnostic code', async () => {
    const { repository } = createRepositoryMock()
    const reportAuthenticationError = createReportAuthenticationErrorMock()

    const service = createGatewayBuyerKeyDbAuthService({
      buyerApiKeyRepository: repository,
      reportAuthenticationError,
      createDisplayPrefix: () => {
        throw new Error('prefix derivation failed')
      },
    })

    const result = await service.authenticate({ presentedKey: 'eak_valid_shape', model: 'gpt-5.3-codex' })

    expect(result).toEqual(Object.freeze({ ok: false, errorCode: GATEWAY_BUYER_KEY_DB_AUTH_REJECTION_CODE }))
    expect(reportAuthenticationError).toHaveBeenCalledTimes(1)
    expect(reportAuthenticationError).toHaveBeenCalledWith(
      Object.freeze({ code: 'gateway_buyer_key_prefix_derivation_failed' }),
      Object.freeze({ code: 'gateway_buyer_key_prefix_derivation_failed' }),
    )
    expect(result).not.toHaveProperty('diagnosticCode')
    expect(result).not.toHaveProperty('message')
    expect(Object.isFrozen(result)).toBe(true)
  })
})
