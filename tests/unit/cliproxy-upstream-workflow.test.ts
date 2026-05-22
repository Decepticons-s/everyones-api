import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import {
  assertSafeCliproxySourcePath,
  buildCliproxySyncPlan,
  buildCliproxyVendorBoundaryDiffArgs,
  classifyCliproxyVendorChangeSet,
  findExcludedRuntimeStatePaths,
  parseCliproxyUpstreamMetadata,
  validateCliproxyUpstreamMetadata,
} from '../../scripts/cliproxy-upstream-workflow'

interface PackageJson {
  scripts?: Record<string, string>
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageJson
}

describe('CLIProxy upstream workflow guardrails', () => {
  test('validates the vendored upstream metadata contract', () => {
    const upstreamText = readFileSync(join(process.cwd(), 'vendor/cliproxyapi/UPSTREAM.md'), 'utf8')
    const metadata = parseCliproxyUpstreamMetadata(upstreamText)

    expect(validateCliproxyUpstreamMetadata(upstreamText)).toEqual([])
    expect(metadata).toEqual({
      source: 'https://github.com/router-for-me/CLIProxyAPI',
      license: 'MIT',
      importedCommit: '21fad9dbb447a2ab70d51d0ac3e3d032525a6054',
      importedAt: '2026-05-21',
    })
  })

  test('detects runtime state that must never be copied into vendor', () => {
    expect(
      findExcludedRuntimeStatePaths([
        'vendor/cliproxyapi/.git/config',
        'vendor/cliproxyapi/auths/claude.json',
        'vendor/cliproxyapi/config.yaml',
        'vendor/cliproxyapi/server.log',
        'vendor/cliproxyapi/.env.local',
        'vendor/cliproxyapi/.env.cluster.example',
        'vendor/cliproxyapi/secrets/client.pem',
        'vendor/cliproxyapi/config.example.yaml',
      ]),
    ).toEqual([
      'vendor/cliproxyapi/.git/config',
      'vendor/cliproxyapi/auths/claude.json',
      'vendor/cliproxyapi/config.yaml',
      'vendor/cliproxyapi/server.log',
      'vendor/cliproxyapi/.env.local',
      'vendor/cliproxyapi/secrets/client.pem',
    ])
  })

  test('blocks PRs that mix vendor snapshots with business code', () => {
    expect(
      classifyCliproxyVendorChangeSet([
        'vendor/cliproxyapi/sdk/cliproxy/service.go',
        'src/app/api/v1/chat/completions/route.ts',
      ]),
    ).toEqual({
      allowed: false,
      reason: 'Do not mix vendor/cliproxyapi changes with normal business code changes.',
    })
  })

  test('includes vendor deletions in PR boundary checks', () => {
    expect(buildCliproxyVendorBoundaryDiffArgs('origin/main...HEAD')).toEqual([
      'diff',
      '--name-only',
      '--diff-filter=ACDMRTUXB',
      'origin/main...HEAD',
    ])
    expect(buildCliproxyVendorBoundaryDiffArgs()).toEqual(['diff', '--name-only', '--cached', '--diff-filter=ACDMRTUXB'])
  })

  test('allows vendor-only syncs and business-only changes', () => {
    expect(
      classifyCliproxyVendorChangeSet([
        'vendor/cliproxyapi/sdk/cliproxy/service.go',
        'vendor/cliproxyapi/UPSTREAM.md',
      ]),
    ).toEqual({ allowed: true })

    expect(
      classifyCliproxyVendorChangeSet([
        'src/app/api/v1/chat/completions/route.ts',
        'tests/unit/docker-compose-cpa-router-config.test.ts',
      ]),
    ).toEqual({ allowed: true })
  })

  test('rejects symlinks while traversing an upstream sync source', () => {
    const sourceDir = mkdtempSync(join(tmpdir(), 'cliproxy-sync-'))
    const targetPath = join(sourceDir, 'token.key')
    const symlinkPath = join(sourceDir, 'linked-token.key')

    try {
      writeFileSync(targetPath, 'secret')
      symlinkSync(targetPath, symlinkPath)

      expect(() => assertSafeCliproxySourcePath(sourceDir, targetPath)).not.toThrow()
      expect(() => assertSafeCliproxySourcePath(sourceDir, symlinkPath)).toThrow(
        'Refusing to copy symlink from upstream vendor source: linked-token.key',
      )
    } finally {
      rmSync(sourceDir, { recursive: true, force: true })
    }
  })

  test('builds an explicit safe sync plan for a target upstream commit', () => {
    expect(
      buildCliproxySyncPlan({
        sourceDir: '/tmp/CLIProxyAPI',
        commit: '0123456789abcdef0123456789abcdef01234567',
        importedAt: '2026-05-22',
      }),
    ).toEqual({
      sourceDir: '/tmp/CLIProxyAPI',
      vendorDir: 'vendor/cliproxyapi',
      commit: '0123456789abcdef0123456789abcdef01234567',
      importedAt: '2026-05-22',
      excludedRuntimeState: ['.git', 'auths', 'config.yaml', '*.log', '.env', '.env.local', '.env.*.local', '.npmrc', '*.pem', '*.key', '*.crt'],
      preservedFiles: ['UPSTREAM.md'],
    })
  })

  test('exposes package scripts for upstream checks, syncs, and PR boundary guardrails', () => {
    const packageJson = readPackageJson()

    expect(packageJson.scripts?.['cliproxy:upstream:check']).toBe('tsx scripts/cliproxy-upstream-workflow.ts check')
    expect(packageJson.scripts?.['cliproxy:upstream:sync']).toBe('tsx scripts/cliproxy-upstream-workflow.ts sync')
    expect(packageJson.scripts?.['cliproxy:vendor-boundary']).toBe('tsx scripts/cliproxy-upstream-workflow.ts guard')
  })
})
