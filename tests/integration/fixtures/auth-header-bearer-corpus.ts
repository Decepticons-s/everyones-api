export type AcceptedBearerAuthorizationHeaderCorpusEntry = Readonly<{
  scheme: 'Bearer' | 'bearer' | 'BEARER'
  separator: ' ' | '   '
}>

export const ACCEPTED_BEARER_AUTHORIZATION_HEADERS = Object.freeze([
  Object.freeze({
    scheme: 'Bearer' as const,
    separator: ' ' as const,
  }),
  Object.freeze({
    scheme: 'bearer' as const,
    separator: ' ' as const,
  }),
  Object.freeze({
    scheme: 'BEARER' as const,
    separator: ' ' as const,
  }),
  Object.freeze({
    scheme: 'Bearer' as const,
    separator: '   ' as const,
  }),
] as const satisfies readonly AcceptedBearerAuthorizationHeaderCorpusEntry[])

export const REJECTED_BEARER_AUTHORIZATION_HEADERS = Object.freeze([
  Object.freeze({ authorizationHeader: 'Bearer' }),
  Object.freeze({ authorizationHeader: 'Bearer   ' }),
  Object.freeze({ authorizationHeader: 'Bearer\ttoken' }),
  Object.freeze({ authorizationHeader: 'Bearer token extra' }),
  Object.freeze({ authorizationHeader: 'Token token' }),
] as const)

export function materializeBearerAuthorizationHeader(
  entry: AcceptedBearerAuthorizationHeaderCorpusEntry,
  token: string,
): string {
  return `${entry.scheme}${entry.separator}${token}`
}
