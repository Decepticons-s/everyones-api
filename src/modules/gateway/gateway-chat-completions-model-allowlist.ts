const GATEWAY_BETA_ALLOWED_MODELS = Object.freeze([
  'gpt-5.5',
  'gpt-5.4',
  'gpt-5.3-codex',
  'gpt-5.3-codex-spark',
] as const)

const GATEWAY_BETA_ALLOWED_MODEL_SET = new Set<string>(GATEWAY_BETA_ALLOWED_MODELS)

export function isGatewayChatCompletionsModelAllowed(model: string): boolean {
  return GATEWAY_BETA_ALLOWED_MODEL_SET.has(model)
}
