import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadEnvConfig } from '@next/env'

type GatewayClientCliSmokeCheck =
  | Readonly<{ name: 'codex-cli-responses'; status: 'ok'; matchedExpectedText: true }>
  | Readonly<{ name: 'codex-cli-responses-tool-loop'; status: 'ok'; matchedExpectedText: true }>
  | Readonly<{ name: 'claude-code-default-model-messages'; status: 'ok'; matchedExpectedText: true }>
  | Readonly<{ name: 'claude-code-messages'; status: 'ok'; matchedExpectedText: true }>
  | Readonly<{ name: 'claude-code-messages-tool-loop'; status: 'ok'; matchedExpectedText: true }>

export type GatewayClientCliSmokeResult = Readonly<{
  status: 'ok'
  checks: readonly GatewayClientCliSmokeCheck[]
  limitation: string
}>

type GatewayClientCliSmokeTarget = 'codex' | 'claude'

export type GatewayClientCliSmokeEnv = Readonly<{
  buyerBaseUrl: string
  buyerApiKey: string
  smokeModel: string
  smokePrompt: string
  expectedText: string
  targets: readonly GatewayClientCliSmokeTarget[]
  codexBin: string
  claudeBin: string
  timeoutMs: number
}>

export type GatewayClientCliSmokeCommandRunner = (
  command: string,
  args: readonly string[],
  options: Readonly<{
    env: NodeJS.ProcessEnv
    input?: string
    timeoutMs: number
  }>,
) => Promise<Readonly<{ stdout: string; stderr: string }>>

type GatewayClientCliSmokeDependencies = Readonly<{
  env: GatewayClientCliSmokeEnv
  runCommand?: GatewayClientCliSmokeCommandRunner
}>

const DEFAULT_EXPECTED_TEXT = 'gateway-ok'
const DEFAULT_SMOKE_PROMPT = `Reply with exactly: ${DEFAULT_EXPECTED_TEXT}`
const DEFAULT_TARGETS: readonly GatewayClientCliSmokeTarget[] = Object.freeze(['codex', 'claude'])
const DEFAULT_TIMEOUT_MS = 120_000
const CODEX_EXEC_BASE_ARGS: readonly string[] = Object.freeze([
  'exec',
  '--disable',
  'plugins',
  '--ephemeral',
  '--ignore-rules',
  '--json',
  '--skip-git-repo-check',
])
const LIMITATION = 'Validates real Codex, Claude Code key/baseURL-only default-model text turns, explicit-model text turns, and local shell tool loops through the buyer gateway.'

export function readGatewayClientCliSmokeEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GatewayClientCliSmokeEnv {
  const buyerBaseUrl = readRequiredEnvValue(env, 'BUYER_BASE_URL')
  const buyerApiKey = readRequiredEnvValue(env, 'BUYER_API_KEY')
  const smokeModel = (env.GATEWAY_CLIENT_SMOKE_MODEL ?? env.SMOKE_MODEL ?? '').trim()
  if (smokeModel.length === 0) {
    throw new Error('SMOKE_MODEL or GATEWAY_CLIENT_SMOKE_MODEL is required.')
  }

  const expectedText = (env.GATEWAY_CLIENT_SMOKE_EXPECTED_TEXT ?? DEFAULT_EXPECTED_TEXT).trim()
  if (expectedText.length === 0) {
    throw new Error('GATEWAY_CLIENT_SMOKE_EXPECTED_TEXT must not be blank.')
  }

  const smokePrompt = (env.GATEWAY_CLIENT_SMOKE_PROMPT ?? DEFAULT_SMOKE_PROMPT).trim()
  if (smokePrompt.length === 0) {
    throw new Error('GATEWAY_CLIENT_SMOKE_PROMPT must not be blank.')
  }

  assertSafeBearerToken(buyerApiKey, 'BUYER_API_KEY')

  return Object.freeze({
    buyerBaseUrl: normalizeBuyerBaseUrl(buyerBaseUrl),
    buyerApiKey,
    smokeModel,
    smokePrompt,
    expectedText,
    targets: parseTargets(env.GATEWAY_CLIENT_SMOKE_TARGETS),
    codexBin: (env.CODEX_BIN ?? 'codex').trim() || 'codex',
    claudeBin: (env.CLAUDE_BIN ?? 'claude').trim() || 'claude',
    timeoutMs: parseTimeoutMs(env.GATEWAY_CLIENT_SMOKE_TIMEOUT_MS),
  })
}

export async function runGatewayClientCliSmoke(
  dependencies: GatewayClientCliSmokeDependencies,
): Promise<GatewayClientCliSmokeResult> {
  const runCommand = dependencies.runCommand ?? runCommandDefault
  const checks: GatewayClientCliSmokeCheck[] = []

  if (dependencies.env.targets.includes('codex')) {
    checks.push(...await runCodexCliSmoke(dependencies.env, runCommand))
  }

  if (dependencies.env.targets.includes('claude')) {
    checks.push(...await runClaudeCodeSmoke(dependencies.env, runCommand))
  }

  return Object.freeze({
    status: 'ok' as const,
    checks: Object.freeze(checks),
    limitation: LIMITATION,
  })
}

export function serializeGatewayClientCliSmokeResult(result: GatewayClientCliSmokeResult): string {
  return JSON.stringify(result, null, 2)
}

export function sanitizeGatewayClientCliSmokeError(error: unknown, sensitiveValues: readonly string[]): Error {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const exactRedactedMessage = sensitiveValues
    .filter((value) => value.length > 0)
    .reduce((message, sensitiveValue) => message.replaceAll(sensitiveValue, '[REDACTED]'), rawMessage)
  const tokenLikeRedactedMessage = exactRedactedMessage.replace(
    /authorization|cookie|bearer|access[_-]?token|refresh[_-]?token|api(?:_|-|\s)?key|secret/gi,
    '[REDACTED]',
  )

  return new Error(tokenLikeRedactedMessage.replace(/eak_[A-Za-z0-9_-]+/g, '[REDACTED]'))
}

async function runCodexCliSmoke(
  env: GatewayClientCliSmokeEnv,
  runCommand: GatewayClientCliSmokeCommandRunner,
): Promise<readonly GatewayClientCliSmokeCheck[]> {
  const codexHome = await mkdtemp(join(tmpdir(), 'everyones-codex-cli-smoke-'))
  try {
    await writeFile(join(codexHome, 'config.toml'), createCodexConfig(env), { encoding: 'utf8', mode: 0o600 })
    const commandEnv = Object.freeze({
      ...process.env,
      CODEX_HOME: codexHome,
      OPENAI_API_KEY: env.buyerApiKey,
    } satisfies NodeJS.ProcessEnv)

    const result = await runCommand(env.codexBin, [...CODEX_EXEC_BASE_ARGS, env.smokePrompt], {
      env: commandEnv,
      timeoutMs: env.timeoutMs,
    })

    if (!containsExpectedText(`${result.stdout}\n${result.stderr}`, env.expectedText)) {
      throw new Error('Codex CLI smoke completed without the expected text.')
    }

    return Object.freeze([
      Object.freeze({
        name: 'codex-cli-responses' as const,
        status: 'ok' as const,
        matchedExpectedText: true as const,
      }),
      await runCodexCliToolLoopSmoke(env, runCommand, codexHome, commandEnv),
    ])
  } finally {
    await rm(codexHome, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function runClaudeCodeSmoke(
  env: GatewayClientCliSmokeEnv,
  runCommand: GatewayClientCliSmokeCommandRunner,
): Promise<readonly GatewayClientCliSmokeCheck[]> {
  const commandEnv = Object.freeze({
    ...process.env,
    ANTHROPIC_BASE_URL: env.buyerBaseUrl,
    ANTHROPIC_API_KEY: env.buyerApiKey,
  } satisfies NodeJS.ProcessEnv)

  const defaultModelResult = await runCommand(
    env.claudeBin,
    ['--bare', '--setting-sources', 'local', '--output-format', 'json', '-p', env.smokePrompt],
    {
      env: commandEnv,
      timeoutMs: env.timeoutMs,
    },
  )

  if (!containsExpectedText(defaultModelResult.stdout, env.expectedText)) {
    throw new Error('Claude Code default-model smoke completed without the expected text.')
  }

  const explicitModelResult = await runCommand(
    env.claudeBin,
    ['--bare', '--setting-sources', 'local', '--model', env.smokeModel, '--output-format', 'json', '-p', env.smokePrompt],
    {
      env: commandEnv,
      timeoutMs: env.timeoutMs,
    },
  )

  if (!containsExpectedText(explicitModelResult.stdout, env.expectedText)) {
    throw new Error('Claude Code smoke completed without the expected text.')
  }

  return Object.freeze([
    Object.freeze({
      name: 'claude-code-default-model-messages' as const,
      status: 'ok' as const,
      matchedExpectedText: true as const,
    }),
    Object.freeze({
      name: 'claude-code-messages' as const,
      status: 'ok' as const,
      matchedExpectedText: true as const,
    }),
    await runClaudeCodeToolLoopSmoke(env, runCommand),
  ])
}

async function runCodexCliToolLoopSmoke(
  env: GatewayClientCliSmokeEnv,
  runCommand: GatewayClientCliSmokeCommandRunner,
  codexHome: string,
  commandEnv: NodeJS.ProcessEnv,
): Promise<GatewayClientCliSmokeCheck> {
  const codexWorkdir = await mkdtemp(join(tmpdir(), 'everyones-codex-cli-tool-smoke-'))
  const expectedMarker = `codex-marker-${randomUUID()}`
  try {
    await writeFile(join(codexWorkdir, 'marker.txt'), `${expectedMarker}\n`, { encoding: 'utf8', mode: 0o600 })
    const result = await runCommand(
      env.codexBin,
      [
        ...CODEX_EXEC_BASE_ARGS,
        '--cd',
        codexWorkdir,
        'Use shell command cat marker.txt to read the marker, then reply with exactly the marker and nothing else.',
      ],
      {
        env: Object.freeze({
          ...commandEnv,
          CODEX_HOME: codexHome,
          OPENAI_API_KEY: env.buyerApiKey,
        } satisfies NodeJS.ProcessEnv),
        timeoutMs: env.timeoutMs,
      },
    )

    if (!containsExpectedText(`${result.stdout}\n${result.stderr}`, expectedMarker)) {
      throw new Error('Codex CLI tool-loop smoke completed without the expected marker.')
    }

    return Object.freeze({
      name: 'codex-cli-responses-tool-loop' as const,
      status: 'ok' as const,
      matchedExpectedText: true as const,
    })
  } finally {
    await rm(codexWorkdir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function runClaudeCodeToolLoopSmoke(
  env: GatewayClientCliSmokeEnv,
  runCommand: GatewayClientCliSmokeCommandRunner,
): Promise<GatewayClientCliSmokeCheck> {
  const claudeWorkdir = await mkdtemp(join(tmpdir(), 'everyones-claude-code-tool-smoke-'))
  const expectedMarker = `claude-marker-${randomUUID()}`
  try {
    await writeFile(join(claudeWorkdir, 'marker.txt'), `${expectedMarker}\n`, { encoding: 'utf8', mode: 0o600 })
    const result = await runCommand(
      env.claudeBin,
      [
        '--bare',
        '--setting-sources',
        'local',
        '--model',
        env.smokeModel,
        '--tools',
        'Bash',
        '--allowedTools',
        'Bash',
        '--permission-mode',
        'bypassPermissions',
        '--output-format',
        'json',
        '-p',
        `Use Bash to run cat ${join(claudeWorkdir, 'marker.txt')}, then reply exactly with the marker and nothing else.`,
      ],
      {
        env: Object.freeze({
          ...process.env,
          ANTHROPIC_BASE_URL: env.buyerBaseUrl,
          ANTHROPIC_API_KEY: env.buyerApiKey,
        } satisfies NodeJS.ProcessEnv),
        timeoutMs: env.timeoutMs,
      },
    )

    if (!containsExpectedText(result.stdout, expectedMarker)) {
      throw new Error('Claude Code tool-loop smoke completed without the expected marker.')
    }

    return Object.freeze({
      name: 'claude-code-messages-tool-loop' as const,
      status: 'ok' as const,
      matchedExpectedText: true as const,
    })
  } finally {
    await rm(claudeWorkdir, { recursive: true, force: true }).catch(() => undefined)
  }
}

function createCodexConfig(env: GatewayClientCliSmokeEnv): string {
  return [
    `model = ${tomlString(env.smokeModel)}`,
    'model_provider = "everyones"',
    'approval_policy = "never"',
    'sandbox_mode = "danger-full-access"',
    '',
    '[model_providers.everyones]',
    'name = "Everyones API"',
    `base_url = ${tomlString(env.buyerBaseUrl)}`,
    'wire_api = "responses"',
    'env_key = "OPENAI_API_KEY"',
    '',
  ].join('\n')
}

function containsExpectedText(output: string, expectedText: string): boolean {
  if (output.includes(expectedText)) {
    return true
  }

  for (const line of output.split(/\r?\n/u)) {
    const trimmedLine = line.trim()
    if (trimmedLine.length === 0 || !trimmedLine.startsWith('{')) {
      continue
    }

    try {
      const parsed = JSON.parse(trimmedLine) as unknown
      if (jsonValueContainsExpectedText(parsed, expectedText)) {
        return true
      }
    } catch {
      continue
    }
  }

  return false
}

function jsonValueContainsExpectedText(value: unknown, expectedText: string): boolean {
  if (typeof value === 'string') {
    return value === expectedText
  }

  if (Array.isArray(value)) {
    return value.some((entry) => jsonValueContainsExpectedText(entry, expectedText))
  }

  if (value && typeof value === 'object') {
    return Object.values(value).some((entry) => jsonValueContainsExpectedText(entry, expectedText))
  }

  return false
}

async function runCommandDefault(
  command: string,
  args: readonly string[],
  options: Readonly<{ env: NodeJS.ProcessEnv; input?: string; timeoutMs: number }>,
): Promise<Readonly<{ stdout: string; stderr: string }>> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      env: { ...options.env } as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`${command} timed out.`))
    }, options.timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk))
    child.on('error', (error: Error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.on('close', (code: number | null) => {
      clearTimeout(timeout)
      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      if (code === 0) {
        resolve(Object.freeze({ stdout, stderr }))
        return
      }

      reject(new Error(`${command} exited with ${String(code)}. ${stderr || stdout}`.trim()))
    })

    if (options.input !== undefined) {
      child.stdin.end(options.input)
    } else {
      child.stdin.end()
    }
  })
}

function readRequiredEnvValue(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name]?.trim()
  if (!value) {
    throw new Error(`${name} is required.`)
  }
  return value
}

function parseTargets(rawTargets: string | undefined): readonly GatewayClientCliSmokeTarget[] {
  if (!rawTargets || rawTargets.trim().length === 0) {
    return DEFAULT_TARGETS
  }

  const targets = rawTargets
    .split(',')
    .map((target) => target.trim().toLowerCase())
    .filter((target) => target.length > 0)

  if (targets.length === 0) {
    throw new Error('GATEWAY_CLIENT_SMOKE_TARGETS must include codex, claude, or both.')
  }

  const uniqueTargets = Array.from(new Set(targets))
  for (const target of uniqueTargets) {
    if (target !== 'codex' && target !== 'claude') {
      throw new Error('GATEWAY_CLIENT_SMOKE_TARGETS must include only codex and claude.')
    }
  }

  return Object.freeze(uniqueTargets as GatewayClientCliSmokeTarget[])
}

function parseTimeoutMs(rawTimeoutMs: string | undefined): number {
  if (!rawTimeoutMs || rawTimeoutMs.trim().length === 0) {
    return DEFAULT_TIMEOUT_MS
  }

  if (!/^[0-9]+$/u.test(rawTimeoutMs.trim())) {
    throw new Error('GATEWAY_CLIENT_SMOKE_TIMEOUT_MS must be a positive integer.')
  }

  const timeoutMs = Number.parseInt(rawTimeoutMs, 10)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 600_000) {
    throw new Error('GATEWAY_CLIENT_SMOKE_TIMEOUT_MS must be between 1000 and 600000.')
  }

  return timeoutMs
}

function normalizeBuyerBaseUrl(rawBaseUrl: string): string {
  const parsedUrl = new URL(rawBaseUrl)
  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('BUYER_BASE_URL must not include credentials, query, or hash.')
  }

  if (parsedUrl.protocol !== 'https:' && !isLocalhost(parsedUrl.hostname)) {
    throw new Error('BUYER_BASE_URL must use HTTPS unless it targets localhost.')
  }

  const pathname = parsedUrl.pathname.replace(/\/+$/u, '')
  parsedUrl.pathname = pathname.length === 0 ? '/' : pathname
  return parsedUrl.toString().replace(/\/$/u, '')
}

function assertSafeBearerToken(value: string, name: string): void {
  if (value.trim() !== value || /[\s,]/u.test(value)) {
    throw new Error(`${name} must be a single bearer token without whitespace or commas.`)
  }
}

function isLocalhost(hostname: string): boolean {
  const normalizedHostname = hostname.toLowerCase()
  return normalizedHostname === 'localhost' || normalizedHostname === '127.0.0.1' || normalizedHostname === '::1'
}

function tomlString(value: string): string {
  return JSON.stringify(value)
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd())
  let env: GatewayClientCliSmokeEnv

  try {
    env = readGatewayClientCliSmokeEnv()
    const result = await runGatewayClientCliSmoke({ env })
    console.log(serializeGatewayClientCliSmokeResult(result))
  } catch (error) {
    const sanitizedError = sanitizeGatewayClientCliSmokeError(error, [process.env.BUYER_API_KEY ?? ''])
    console.error(sanitizedError.message)
    process.exitCode = 1
  }
}

if (process.argv[1]?.endsWith('gateway-client-cli-smoke.ts')) {
  void main()
}
