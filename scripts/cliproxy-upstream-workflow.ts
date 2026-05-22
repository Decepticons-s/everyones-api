import { execFileSync } from 'node:child_process'
import type { Stats } from 'node:fs'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'

const CLIPROXY_SOURCE = 'https://github.com/router-for-me/CLIProxyAPI'
const CLIPROXY_LICENSE = 'MIT'
const CLIPROXY_VENDOR_DIR = 'vendor/cliproxyapi'
const EXCLUDED_RUNTIME_STATE = ['.git', 'auths', 'config.yaml', '*.log', '.env', '.env.local', '.env.*.local', '.npmrc', '*.pem', '*.key', '*.crt'] as const
const PRESERVED_FILES = ['UPSTREAM.md'] as const
const VENDOR_MIX_REASON = 'Do not mix vendor/cliproxyapi changes with normal business code changes.'
const GUARD_DIFF_FILTER = '--diff-filter=ACDMRTUXB'
const SHA_PATTERN = /^[0-9a-f]{40}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface CliproxyUpstreamMetadata {
  source: string
  license: string
  importedCommit: string
  importedAt: string
}

export interface CliproxySyncPlan {
  sourceDir: string
  vendorDir: string
  commit: string
  importedAt: string
  excludedRuntimeState: string[]
  preservedFiles: string[]
}

export interface VendorChangeSetClassification {
  allowed: boolean
  reason?: string
}

interface SyncPlanOptions {
  sourceDir: string
  commit: string
  importedAt: string
}

function normalizeRepoPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\/+/, '')
}

function getMetadataValue(markdown: string, label: string): string {
  const match = markdown.match(new RegExp(`^${label}:\\s*(.+)$`, 'm'))

  if (!match) {
    throw new Error(`Missing ${label} in vendor/cliproxyapi/UPSTREAM.md`)
  }

  return match[1].trim()
}

function stripVendorPrefix(path: string): string {
  const normalizedPath = normalizeRepoPath(path)
  const prefix = `${CLIPROXY_VENDOR_DIR}/`

  if (normalizedPath.startsWith(prefix)) {
    return normalizedPath.slice(prefix.length)
  }

  return normalizedPath
}

function isVendorPath(path: string): boolean {
  const normalizedPath = normalizeRepoPath(path)
  return normalizedPath === CLIPROXY_VENDOR_DIR || normalizedPath.startsWith(`${CLIPROXY_VENDOR_DIR}/`)
}

function isExcludedRuntimeStatePath(path: string): boolean {
  const vendorPath = stripVendorPrefix(path)

  return (
    vendorPath === '.git' ||
    vendorPath.startsWith('.git/') ||
    vendorPath === 'auths' ||
    vendorPath.startsWith('auths/') ||
    vendorPath === 'config.yaml' ||
    vendorPath.endsWith('.log') ||
    vendorPath === '.env' ||
    (vendorPath.startsWith('.env.') && !vendorPath.endsWith('.example')) ||
    vendorPath === '.npmrc' ||
    vendorPath.endsWith('.pem') ||
    vendorPath.endsWith('.key') ||
    vendorPath.endsWith('.crt')
  )
}

function listPathsRecursive(rootDir: string, relativeDir = ''): string[] {
  const absoluteDir = join(rootDir, relativeDir)

  return readdirSync(absoluteDir, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
    const vendorPath = `${CLIPROXY_VENDOR_DIR}/${relativePath}`

    if (!entry.isDirectory()) {
      return [vendorPath]
    }

    return [vendorPath, ...listPathsRecursive(rootDir, relativePath)]
  })
}

function getChangedFilesFromGit(args: string[]): string[] {
  const output = execFileSync('git', args, { encoding: 'utf8' })
  return output.split(/\r?\n/).map(normalizeRepoPath).filter(Boolean)
}

function getArgValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name)

  if (index < 0) {
    return undefined
  }

  return args[index + 1]
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10)
}

export function buildCliproxyVendorBoundaryDiffArgs(baseRef?: string): string[] {
  if (baseRef) {
    return ['diff', '--name-only', GUARD_DIFF_FILTER, baseRef]
  }

  return ['diff', '--name-only', '--cached', GUARD_DIFF_FILTER]
}

function getBoundaryDiffArgs(args: readonly string[]): string[] {
  const explicitBase = getArgValue(args, '--base') ?? process.env.CLIPROXY_VENDOR_BOUNDARY_BASE

  if (explicitBase) {
    return buildCliproxyVendorBoundaryDiffArgs(explicitBase)
  }

  if (process.env.GITHUB_BASE_REF) {
    return buildCliproxyVendorBoundaryDiffArgs(`origin/${process.env.GITHUB_BASE_REF}...HEAD`)
  }

  return buildCliproxyVendorBoundaryDiffArgs()
}

function assertCleanSourceCheckout(sourceDir: string): void {
  const output = execFileSync('git', ['-C', sourceDir, 'status', '--short'], { encoding: 'utf8' }).trim()

  if (output) {
    throw new Error('Upstream source checkout must be clean before syncing vendor/cliproxyapi.')
  }
}

function getSafeSourceStats(sourceRoot: string, sourcePath: string): Stats {
  const stats = lstatSync(sourcePath)
  const relativeSourcePath = normalizeRepoPath(relative(sourceRoot, sourcePath))

  if (!stats) {
    throw new Error(`Upstream vendor source path not found: ${relativeSourcePath}`)
  }

  if (stats.isSymbolicLink()) {
    throw new Error(`Refusing to copy symlink from upstream vendor source: ${relativeSourcePath}`)
  }

  const sourceRootRealPath = realpathSync(sourceRoot)
  const sourcePathRealPath = realpathSync(sourcePath)
  const sourceRootPrefix = sourceRootRealPath.endsWith(sep) ? sourceRootRealPath : `${sourceRootRealPath}${sep}`

  if (sourcePathRealPath !== sourceRootRealPath && !sourcePathRealPath.startsWith(sourceRootPrefix)) {
    throw new Error(`Refusing to copy path outside upstream vendor source: ${relativeSourcePath}`)
  }

  return stats
}

export function assertSafeCliproxySourcePath(sourceRoot: string, sourcePath: string): void {
  getSafeSourceStats(sourceRoot, sourcePath)
}

function copySourceEntry(sourceRoot: string, relativePath: string, vendorRoot: string): void {
  const sourcePath = join(sourceRoot, relativePath)
  const normalizedRelativePath = relativePath.split(sep).join('/')

  if (isExcludedRuntimeStatePath(normalizedRelativePath)) {
    return
  }

  const destinationPath = join(vendorRoot, relativePath)
  const stats = getSafeSourceStats(sourceRoot, sourcePath)

  if (stats.isDirectory()) {
    mkdirSync(destinationPath, { recursive: true })

    for (const child of readdirSync(sourcePath)) {
      copySourceEntry(sourceRoot, join(relativePath, child), vendorRoot)
    }

    return
  }

  cpSync(sourcePath, destinationPath)
}

function updateUpstreamMetadata(upstreamText: string, plan: CliproxySyncPlan): string {
  return upstreamText
    .replace(/^Imported commit:\s*.+$/m, `Imported commit: ${plan.commit}`)
    .replace(/^Imported at:\s*.+$/m, `Imported at: ${plan.importedAt}`)
}

function readValidatedUpstreamTemplate(vendorRoot: string, plan: CliproxySyncPlan): string {
  const upstreamPath = join(vendorRoot, 'UPSTREAM.md')

  if (!existsSync(upstreamPath)) {
    throw new Error('vendor/cliproxyapi/UPSTREAM.md must exist before applying a sync.')
  }

  const upstreamText = readFileSync(upstreamPath, 'utf8')
  const updatedText = updateUpstreamMetadata(upstreamText, plan)
  const errors = validateCliproxyUpstreamMetadata(updatedText)

  if (errors.length > 0) {
    throw new Error(errors.join('\n'))
  }

  return updatedText
}

function syncVendorSnapshot(plan: CliproxySyncPlan): void {
  const vendorRoot = join(process.cwd(), plan.vendorDir)

  if (!existsSync(plan.sourceDir)) {
    throw new Error(`Upstream source directory not found: ${plan.sourceDir}`)
  }

  const updatedUpstreamText = readValidatedUpstreamTemplate(vendorRoot, plan)
  assertCleanSourceCheckout(plan.sourceDir)
  mkdirSync(vendorRoot, { recursive: true })

  for (const entry of readdirSync(vendorRoot)) {
    if (!plan.preservedFiles.includes(entry)) {
      rmSync(join(vendorRoot, entry), { recursive: true, force: true })
    }
  }

  for (const entry of readdirSync(plan.sourceDir)) {
    copySourceEntry(plan.sourceDir, entry, vendorRoot)
  }

  writeFileSync(join(vendorRoot, 'UPSTREAM.md'), updatedUpstreamText)
}

export function parseCliproxyUpstreamMetadata(markdown: string): CliproxyUpstreamMetadata {
  return {
    source: getMetadataValue(markdown, 'Source'),
    license: getMetadataValue(markdown, 'License'),
    importedCommit: getMetadataValue(markdown, 'Imported commit'),
    importedAt: getMetadataValue(markdown, 'Imported at'),
  }
}

export function validateCliproxyUpstreamMetadata(markdown: string): string[] {
  try {
    const metadata = parseCliproxyUpstreamMetadata(markdown)
    const errors = [
      metadata.source === CLIPROXY_SOURCE ? undefined : `Unexpected CLIProxyAPI source: ${metadata.source}`,
      metadata.license === CLIPROXY_LICENSE ? undefined : `Unexpected CLIProxyAPI license: ${metadata.license}`,
      SHA_PATTERN.test(metadata.importedCommit) ? undefined : 'Imported commit must be a 40-character lowercase SHA.',
      DATE_PATTERN.test(metadata.importedAt) ? undefined : 'Imported at must use YYYY-MM-DD format.',
    ]

    return errors.filter((error): error is string => Boolean(error))
  } catch (error: unknown) {
    return [error instanceof Error ? error.message : 'Invalid CLIProxyAPI upstream metadata.']
  }
}

export function findExcludedRuntimeStatePaths(paths: readonly string[]): string[] {
  return paths.map(normalizeRepoPath).filter((path) => isVendorPath(path) && isExcludedRuntimeStatePath(path))
}

export function classifyCliproxyVendorChangeSet(paths: readonly string[]): VendorChangeSetClassification {
  const normalizedPaths = paths.map(normalizeRepoPath).filter(Boolean)
  const excludedRuntimeState = findExcludedRuntimeStatePaths(normalizedPaths)

  if (excludedRuntimeState.length > 0) {
    return {
      allowed: false,
      reason: `Runtime credential/state paths are not allowed in vendor/cliproxyapi: ${excludedRuntimeState.join(', ')}`,
    }
  }

  const hasVendorChanges = normalizedPaths.some(isVendorPath)
  const hasNonVendorChanges = normalizedPaths.some((path) => !isVendorPath(path))

  if (hasVendorChanges && hasNonVendorChanges) {
    return { allowed: false, reason: VENDOR_MIX_REASON }
  }

  return { allowed: true }
}

export function buildCliproxySyncPlan(options: SyncPlanOptions): CliproxySyncPlan {
  if (!SHA_PATTERN.test(options.commit)) {
    throw new Error('CLIProxyAPI sync commit must be a 40-character lowercase SHA.')
  }

  if (!DATE_PATTERN.test(options.importedAt)) {
    throw new Error('CLIProxyAPI sync date must use YYYY-MM-DD format.')
  }

  return {
    sourceDir: options.sourceDir,
    vendorDir: CLIPROXY_VENDOR_DIR,
    commit: options.commit,
    importedAt: options.importedAt,
    excludedRuntimeState: [...EXCLUDED_RUNTIME_STATE],
    preservedFiles: [...PRESERVED_FILES],
  }
}

function checkCurrentVendorSnapshot(): string[] {
  const vendorRoot = join(process.cwd(), CLIPROXY_VENDOR_DIR)
  const upstreamText = readFileSync(join(vendorRoot, 'UPSTREAM.md'), 'utf8')

  return [
    ...validateCliproxyUpstreamMetadata(upstreamText),
    ...findExcludedRuntimeStatePaths(listPathsRecursive(vendorRoot)).map(
      (path) => `Runtime credential/state path must not be vendored: ${path}`,
    ),
  ]
}

function runCheck(): void {
  const errors = checkCurrentVendorSnapshot()

  if (errors.length > 0) {
    throw new Error(errors.join('\n'))
  }

  process.stdout.write('CLIProxyAPI upstream snapshot check passed.\n')
}

function runGuard(args: readonly string[]): void {
  const classification = classifyCliproxyVendorChangeSet(getChangedFilesFromGit(getBoundaryDiffArgs(args)))

  if (!classification.allowed) {
    throw new Error(classification.reason ?? 'CLIProxyAPI vendor boundary check failed.')
  }

  process.stdout.write('CLIProxyAPI vendor boundary check passed.\n')
}

function runSync(args: readonly string[]): void {
  const sourceDir = getArgValue(args, '--source') ?? process.env.CLIPROXY_UPSTREAM_DIR
  const commit = getArgValue(args, '--commit') ?? process.env.CLIPROXY_UPSTREAM_COMMIT
  const importedAt = getArgValue(args, '--date') ?? getTodayIsoDate()

  if (!sourceDir || !commit) {
    throw new Error('Usage: tsx scripts/cliproxy-upstream-workflow.ts sync --source <clean-upstream-dir> --commit <40-char-sha> [--date YYYY-MM-DD] [--apply]')
  }

  const plan = buildCliproxySyncPlan({ sourceDir, commit, importedAt })

  if (!args.includes('--apply')) {
    process.stdout.write(`Dry run: would sync ${plan.sourceDir} to ${plan.vendorDir} at ${plan.commit}. Add --apply to copy files.\n`)
    return
  }

  syncVendorSnapshot(plan)
  runCheck()
}

function main(): void {
  const [, , command, ...args] = process.argv

  if (command === 'check') {
    runCheck()
    return
  }

  if (command === 'guard') {
    runGuard(args)
    return
  }

  if (command === 'sync') {
    runSync(args)
    return
  }

  throw new Error('Usage: tsx scripts/cliproxy-upstream-workflow.ts <check|guard|sync>')
}

if (process.argv[1]?.endsWith('cliproxy-upstream-workflow.ts')) {
  try {
    main()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'CLIProxyAPI upstream workflow failed.'
    console.error(message)
    process.exit(1)
  }
}
