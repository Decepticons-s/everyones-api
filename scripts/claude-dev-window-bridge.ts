import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const SCHEMA_VERSION = 1
const DONE_MARKER = 'DEV_WINDOW_SLICE_DONE'
const TMUX_BUFFER_NAME = 'everyones-api-dev-window-prompt'
const TMUX_PASTE_SETTLE_MS = 500
const SAFE_TMUX_TARGET_PATTERN = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+\.[0-9]+$/
const LOCK_FILE_NAME = 'dev-window.lock.json'
const PROMPT_FILE_NAME = 'dev-window-prompt.md'
const DONE_FILE_NAME = 'dev-window-done.json'
const TEMP_STATE_DIR_PREFIX = 'claude-dev-window-'

export type DevWindowBridgeState = 'idle' | 'running' | 'done'

export type RunCommand = (command: string, args: readonly string[], stdin?: string) => void
export type WaitForPromptPasteSettle = () => void

export interface DevWindowBridgePaths {
  stateDir: string
  lockFile: string
  promptFile: string
  doneFile: string
}

export interface DevWindowLock {
  schemaVersion: 1
  status: 'running'
  sliceId: string
  startedAt: string
  promptFile: string
}

export interface DevWindowDoneMarker {
  schemaVersion: 1
  marker: 'DEV_WINDOW_SLICE_DONE'
  sliceId: string
  completedAt: string
  summary: string
  checks: readonly string[]
}

export type DevWindowBridgeStatus =
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'running'; lock: DevWindowLock }>
  | Readonly<{ state: 'done'; lock: DevWindowLock; done: DevWindowDoneMarker }>

export interface BuildDevWindowPromptInput {
  slicePrompt: string
  managerNotes?: string
}

export interface StartDevWindowSliceInput extends BuildDevWindowPromptInput {
  stateDir?: string
  tmuxTarget?: string
  nowIso?: string
  runCommand?: RunCommand
  waitForPromptPasteSettle?: WaitForPromptPasteSettle
}

export interface StartDevWindowSliceResult {
  paths: DevWindowBridgePaths
  lock: DevWindowLock
  prompt: string
}

export interface FinishDevWindowSliceInput {
  stateDir?: string
  summary: string
  checks?: readonly string[]
  nowIso?: string
}

export interface FinishDevWindowSliceResult {
  paths: DevWindowBridgePaths
  marker: DevWindowDoneMarker
}

export interface DevWindowBridgeCliOptions {
  stateDir?: string
  slicePrompt?: string
  promptFile?: string
  managerNotes?: string
  tmuxTarget?: string
  summary?: string
  checks: readonly string[]
}

function getProjectSlug(): string {
  return process.cwd().replaceAll(/[\s/\\:]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
}

function getDefaultStateBaseDir(): string {
  const homeDir = process.env.HOME
  if (!homeDir) {
    return join(process.cwd(), '.claude', 'dev-window-bridge')
  }

  return join(homeDir, '.claude', 'dev-window-bridge')
}

function getDefaultStateDir(): string {
  return join(getDefaultStateBaseDir(), getProjectSlug())
}

function isPathInside(basePath: string, candidatePath: string): boolean {
  const relativePath = relative(resolve(basePath), resolve(candidatePath))
  return relativePath === '' || (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
}

function hasDevWindowTempSegment(path: string): boolean {
  return relative(resolve(tmpdir()), resolve(path))
    .split(sep)
    .some((segment) => segment.startsWith(TEMP_STATE_DIR_PREFIX))
}

function resolveAllowedStateDir(stateDir: string): string {
  const resolvedStateDir = resolve(stateDir)
  const isInsideDefaultBase = isPathInside(getDefaultStateBaseDir(), resolvedStateDir)
  const isInsideTempDevWindowDir = isPathInside(tmpdir(), resolvedStateDir) && hasDevWindowTempSegment(resolvedStateDir)

  if (!isInsideDefaultBase && !isInsideTempDevWindowDir) {
    throw new Error('stateDir must be inside the Claude dev-window bridge base directory.')
  }

  return resolvedStateDir
}

function getBridgePaths(stateDir = getDefaultStateDir()): DevWindowBridgePaths {
  const resolvedStateDir = resolveAllowedStateDir(stateDir)

  return Object.freeze({
    stateDir: resolvedStateDir,
    lockFile: join(resolvedStateDir, LOCK_FILE_NAME),
    promptFile: join(resolvedStateDir, PROMPT_FILE_NAME),
    doneFile: join(resolvedStateDir, DONE_FILE_NAME),
  })
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

function assertPathIsNotSymlink(path: string, message: string): void {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw new Error(message)
    }
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return
    }

    throw error
  }
}

function getStateDirBoundary(stateDir: string): string {
  if (isPathInside(getDefaultStateBaseDir(), stateDir)) {
    return getDefaultStateBaseDir()
  }

  return tmpdir()
}

function assertStateDirPathHasNoSymlinks(stateDir: string): void {
  try {
    const boundary = resolve(getStateDirBoundary(stateDir))
    const requestedRelativePath = relative(boundary, resolve(stateDir))
    const realRelativePath = relative(realpathSync(boundary), realpathSync(stateDir))

    if (requestedRelativePath !== realRelativePath) {
      throw new Error('State directory path must not contain symlinks.')
    }
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return
    }

    throw error
  }
}

function assertSafeStatePaths(paths: DevWindowBridgePaths): void {
  assertPathIsNotSymlink(paths.stateDir, 'State directory must not be a symlink.')
  assertStateDirPathHasNoSymlinks(paths.stateDir)
  assertPathIsNotSymlink(paths.lockFile, 'Lock file must not be a symlink.')
  assertPathIsNotSymlink(paths.promptFile, 'Prompt file must not be a symlink.')
  assertPathIsNotSymlink(paths.doneFile, 'Done marker file must not be a symlink.')
}

function readUnknownJsonFile(path: string, invalidMessage: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(invalidMessage)
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDevWindowLock(path: string): DevWindowLock {
  const value = readUnknownJsonFile(path, 'Invalid development window lock file.')

  if (!isRecord(value)) {
    throw new Error('Invalid development window lock file.')
  }

  const { promptFile, schemaVersion, sliceId, startedAt, status } = value
  if (
    schemaVersion !== SCHEMA_VERSION ||
    status !== 'running' ||
    typeof sliceId !== 'string' ||
    sliceId.trim().length === 0 ||
    typeof startedAt !== 'string' ||
    startedAt.trim().length === 0 ||
    typeof promptFile !== 'string' ||
    promptFile.trim().length === 0
  ) {
    throw new Error('Invalid development window lock file.')
  }

  return Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    status: 'running',
    sliceId,
    startedAt,
    promptFile,
  })
}

function readDevWindowDoneMarker(path: string): DevWindowDoneMarker {
  const value = readUnknownJsonFile(path, 'Invalid development window done marker file.')

  if (!isRecord(value)) {
    throw new Error('Invalid development window done marker file.')
  }

  const { checks, completedAt, marker, schemaVersion, sliceId, summary } = value
  if (
    schemaVersion !== SCHEMA_VERSION ||
    marker !== DONE_MARKER ||
    typeof sliceId !== 'string' ||
    sliceId.trim().length === 0 ||
    typeof completedAt !== 'string' ||
    completedAt.trim().length === 0 ||
    typeof summary !== 'string' ||
    summary.trim().length === 0 ||
    !Array.isArray(checks) ||
    !checks.every((check) => typeof check === 'string')
  ) {
    throw new Error('Invalid development window done marker file.')
  }

  return Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    marker: DONE_MARKER,
    sliceId,
    completedAt,
    summary,
    checks: Object.freeze([...checks]),
  })
}

function writeTextFileNoFollow(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const fileDescriptor = openSync(path, constants.O_CREAT | constants.O_TRUNC | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)

  try {
    writeFileSync(fileDescriptor, content)
  } finally {
    closeSync(fileDescriptor)
  }
}

function writeJsonFileNoFollow(path: string, value: unknown): void {
  writeTextFileNoFollow(path, `${JSON.stringify(value, null, 2)}\n`)
}

function handleExistingLock(paths: DevWindowBridgePaths): never {
  const status = getDevWindowBridgeStatus(paths.stateDir)

  if (status.state === 'running') {
    throw new Error('A development window slice is already running.')
  }

  if (status.state === 'done') {
    throw new Error('Previous development window slice is done but not reset by the manager.')
  }

  throw new Error('Development window slice lock already exists.')
}

function writeExclusiveLockFile(paths: DevWindowBridgePaths, lock: DevWindowLock): void {
  mkdirSync(paths.stateDir, { recursive: true })
  assertSafeStatePaths(paths)

  const lockJson = `${JSON.stringify(lock, null, 2)}\n`
  let fileDescriptor: number | undefined

  try {
    fileDescriptor = openSync(paths.lockFile, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)
    writeFileSync(fileDescriptor, lockJson)
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === 'EEXIST') {
      handleExistingLock(paths)
    }

    if (isNodeError(error) && error.code === 'ELOOP') {
      throw new Error('Lock file must not be a symlink.')
    }

    throw error
  } finally {
    if (fileDescriptor !== undefined) {
      closeSync(fileDescriptor)
    }
  }
}

function removeStateFile(path: string, symlinkMessage: string): void {
  assertPathIsNotSymlink(path, symlinkMessage)
  rmSync(path, { force: true })
}

function tryRemoveStateFile(path: string, symlinkMessage: string): void {
  try {
    removeStateFile(path, symlinkMessage)
  } catch {
    return
  }
}

function rollbackStartedSlice(paths: DevWindowBridgePaths): void {
  tryRemoveStateFile(paths.promptFile, 'Prompt file must not be a symlink.')
  tryRemoveStateFile(paths.lockFile, 'Lock file must not be a symlink.')
}

function getNowIso(nowIso?: string): string {
  return nowIso ?? new Date().toISOString()
}

function runCommandWithExecFile(command: string, args: readonly string[], stdin?: string): void {
  execFileSync(command, [...args], stdin === undefined ? { stdio: 'inherit' } : { input: stdin, stdio: ['pipe', 'inherit', 'inherit'] })
}

function readSlicePrompt(input: Pick<DevWindowBridgeCliOptions, 'slicePrompt' | 'promptFile'>): string {
  if (input.slicePrompt) {
    return input.slicePrompt
  }

  if (input.promptFile) {
    return readFileSync(input.promptFile, 'utf8')
  }

  throw new Error('Missing slice prompt. Pass --prompt or --prompt-file.')
}

function readCliOptionValue(args: readonly string[], index: number, option: string): string {
  const value = args[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`Missing value for ${option}.`)
  }

  return value
}

function assertCliOptionNotSet(value: string | undefined, option: string): void {
  if (value !== undefined) {
    throw new Error(`Duplicate option: ${option}`)
  }
}

function assertPromptOptionAllowed(options: DevWindowBridgeCliOptions, option: '--prompt' | '--prompt-file'): void {
  if (option === '--prompt') {
    assertCliOptionNotSet(options.slicePrompt, option)
  }

  if (option === '--prompt-file') {
    assertCliOptionNotSet(options.promptFile, option)
  }

  if (options.slicePrompt !== undefined || options.promptFile !== undefined) {
    throw new Error('Pass either --prompt or --prompt-file, not both.')
  }
}

export function parseDevWindowBridgeCliOptions(args: readonly string[]): DevWindowBridgeCliOptions {
  function parseAt(index: number, options: DevWindowBridgeCliOptions): DevWindowBridgeCliOptions {
    const arg = args[index]
    if (arg === undefined) {
      return options
    }

    if (arg === '--state-dir') {
      assertCliOptionNotSet(options.stateDir, arg)
      return parseAt(index + 2, Object.freeze({ ...options, stateDir: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--prompt') {
      assertPromptOptionAllowed(options, arg)
      return parseAt(index + 2, Object.freeze({ ...options, slicePrompt: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--prompt-file') {
      assertPromptOptionAllowed(options, arg)
      return parseAt(index + 2, Object.freeze({ ...options, promptFile: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--manager-notes') {
      assertCliOptionNotSet(options.managerNotes, arg)
      return parseAt(index + 2, Object.freeze({ ...options, managerNotes: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--tmux-target') {
      assertCliOptionNotSet(options.tmuxTarget, arg)
      return parseAt(index + 2, Object.freeze({ ...options, tmuxTarget: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--summary') {
      assertCliOptionNotSet(options.summary, arg)
      return parseAt(index + 2, Object.freeze({ ...options, summary: readCliOptionValue(args, index, arg) }))
    }

    if (arg === '--check') {
      return parseAt(
        index + 2,
        Object.freeze({ ...options, checks: Object.freeze([...options.checks, readCliOptionValue(args, index, arg)]) }),
      )
    }

    if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`)
    }

    throw new Error(`Unknown argument: ${arg}`)
  }

  return parseAt(0, Object.freeze({ checks: Object.freeze([]) }))
}

function assertNonBlank(value: string, name: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${name} must not be blank.`)
  }
}

function assertSafeTmuxTarget(target: string): void {
  if (!SAFE_TMUX_TARGET_PATTERN.test(target)) {
    throw new Error('tmuxTarget must use session:window.pane with safe characters.')
  }
}

function waitForTmuxPasteToSettle(): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TMUX_PASTE_SETTLE_MS)
}

function sendPromptToTmux(
  target: string,
  prompt: string,
  runCommand: RunCommand,
  waitForPromptPasteSettle: WaitForPromptPasteSettle,
): void {
  assertSafeTmuxTarget(target)
  runCommand('tmux', ['load-buffer', '-b', TMUX_BUFFER_NAME, '-'], prompt)
  runCommand('tmux', ['paste-buffer', '-b', TMUX_BUFFER_NAME, '-t', target])
  waitForPromptPasteSettle()
  runCommand('tmux', ['send-keys', '-t', target, 'Enter'])
}

export function buildDevWindowPrompt(input: BuildDevWindowPromptInput): string {
  assertNonBlank(input.slicePrompt, 'slicePrompt')

  const managerNotes = input.managerNotes?.trim()
  const notesBlock = managerNotes ? `\nManager notes:\n${managerNotes}\n` : ''

  return `You are the single Everyones API development window for this manager-controlled /loop iteration.\n\nWork on one slice only. Do not start parallel development worktrees, parallel feature agents, or additional dev windows. Keep legacy unstaged changes separate.\n\nSlice prompt:\n${input.slicePrompt.trim()}\n${notesBlock}\nRequired workflow:\n1. Run git status --short first and keep staged area empty until the slice is ready.\n2. Use TDD RED→GREEN for the requested slice.\n3. Run targeted tests, npm run typecheck, npm run lint, docker compose config smoke, and git diff --check as applicable.\n4. Run code/security/TypeScript reviews and fix all CRITICAL/HIGH/MEDIUM findings.\n5. Update progress files only for this slice if instructed by the manager.\n6. Do not push, deploy, create PRs, or start another slice.\n7. When done, write the completion marker by running:\n   tsx scripts/claude-dev-window-bridge.ts finish --summary "<short summary>" --check "<check command/result>"\n\nCompletion marker: ${DONE_MARKER}\n`
}

export function startDevWindowSlice(input: StartDevWindowSliceInput): StartDevWindowSliceResult {
  const paths = getBridgePaths(input.stateDir)
  assertSafeStatePaths(paths)

  const prompt = buildDevWindowPrompt(input)
  const lock: DevWindowLock = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    status: 'running',
    sliceId: `slice_${randomUUID()}`,
    startedAt: getNowIso(input.nowIso),
    promptFile: paths.promptFile,
  })

  writeExclusiveLockFile(paths, lock)

  try {
    writeTextFileNoFollow(paths.promptFile, prompt)
    removeStateFile(paths.doneFile, 'Done marker file must not be a symlink.')

    if (input.tmuxTarget) {
      sendPromptToTmux(input.tmuxTarget, prompt, input.runCommand ?? runCommandWithExecFile, input.waitForPromptPasteSettle ?? waitForTmuxPasteToSettle)
    }
  } catch (error: unknown) {
    rollbackStartedSlice(paths)
    throw error
  }

  return Object.freeze({ paths, lock, prompt })
}

export function finishDevWindowSlice(input: FinishDevWindowSliceInput): FinishDevWindowSliceResult {
  const paths = getBridgePaths(input.stateDir)
  assertSafeStatePaths(paths)

  if (!existsSync(paths.lockFile)) {
    throw new Error('No running development window slice lock found.')
  }

  const lock = readDevWindowLock(paths.lockFile)
  assertNonBlank(input.summary, 'summary')

  const marker: DevWindowDoneMarker = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    marker: DONE_MARKER,
    sliceId: lock.sliceId,
    completedAt: getNowIso(input.nowIso),
    summary: input.summary.trim(),
    checks: Object.freeze((input.checks ?? Object.freeze([])).map((check) => check.trim()).filter(Boolean)),
  })

  writeJsonFileNoFollow(paths.doneFile, marker)
  return Object.freeze({ paths, marker })
}

export function getDevWindowBridgeStatus(stateDir?: string): DevWindowBridgeStatus {
  const paths = getBridgePaths(stateDir)
  assertSafeStatePaths(paths)

  if (!existsSync(paths.lockFile)) {
    return Object.freeze({ state: 'idle' })
  }

  const lock = readDevWindowLock(paths.lockFile)
  if (!existsSync(paths.doneFile)) {
    return Object.freeze({ state: 'running', lock })
  }

  return Object.freeze({ state: 'done', lock, done: readDevWindowDoneMarker(paths.doneFile) })
}

export function resetDevWindowBridge(stateDir?: string): void {
  const paths = getBridgePaths(stateDir)
  assertSafeStatePaths(paths)
  removeStateFile(paths.lockFile, 'Lock file must not be a symlink.')
  removeStateFile(paths.promptFile, 'Prompt file must not be a symlink.')
  removeStateFile(paths.doneFile, 'Done marker file must not be a symlink.')
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function runCli(args: readonly string[]): void {
  const [command, ...optionArgs] = args
  const options = parseDevWindowBridgeCliOptions(optionArgs)

  if (command === 'start') {
    const started = startDevWindowSlice(
      Object.freeze({
        stateDir: options.stateDir,
        slicePrompt: readSlicePrompt(options),
        managerNotes: options.managerNotes,
        tmuxTarget: options.tmuxTarget,
      }),
    )
    printJson(started)
    return
  }

  if (command === 'finish') {
    if (!options.summary) {
      throw new Error('Missing finish summary. Pass --summary.')
    }

    printJson(
      finishDevWindowSlice(
        Object.freeze({
          stateDir: options.stateDir,
          summary: options.summary,
          checks: options.checks,
        }),
      ),
    )
    return
  }

  if (command === 'status') {
    printJson(getDevWindowBridgeStatus(options.stateDir))
    return
  }

  if (command === 'reset') {
    resetDevWindowBridge(options.stateDir)
    printJson(Object.freeze({ state: 'idle' }))
    return
  }

  throw new Error('Usage: tsx scripts/claude-dev-window-bridge.ts <start|finish|status|reset> [options]')
}

if (process.argv[1]?.endsWith('claude-dev-window-bridge.ts')) {
  try {
    runCli(process.argv.slice(2))
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    process.stderr.write(`${message}\n`)
    process.exitCode = 1
  }
}
