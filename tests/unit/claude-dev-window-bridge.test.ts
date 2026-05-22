import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import {
  buildDevWindowPrompt,
  finishDevWindowSlice,
  getDevWindowBridgeStatus,
  parseDevWindowBridgeCliOptions,
  resetDevWindowBridge,
  startDevWindowSlice,
  type RunCommand,
} from '../../scripts/claude-dev-window-bridge'

interface PackageJson {
  scripts?: Record<string, string>
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageJson
}

describe('Claude dev window bridge', () => {
  test('builds a serial one-slice development prompt with an explicit finish marker', () => {
    const prompt = buildDevWindowPrompt(
      Object.freeze({
        slicePrompt: 'Implement the next marketplace-first Messages compatibility slice.',
        managerNotes: 'Keep legacy unstaged files separate.',
      }),
    )

    expect(prompt).toContain('Implement the next marketplace-first Messages compatibility slice.')
    expect(prompt).toContain('Keep legacy unstaged files separate.')
    expect(prompt).toContain('one slice only')
    expect(prompt).toContain('Do not start parallel development worktrees')
    expect(prompt).toContain('tsx scripts/claude-dev-window-bridge.ts finish')
    expect(prompt).toContain('DEV_WINDOW_SLICE_DONE')
  })

  test('starts exactly one dev slice and refuses a second slice until reset', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))

    try {
      const started = startDevWindowSlice(
        Object.freeze({
          stateDir,
          slicePrompt: 'Implement /api/v1/messages?beta=true.',
          nowIso: '2026-05-22T00:00:00.000Z',
        }),
      )

      expect(started.lock).toMatchObject({
        schemaVersion: 1,
        status: 'running',
        startedAt: '2026-05-22T00:00:00.000Z',
      })
      expect(started.lock.sliceId).toMatch(/^slice_[0-9a-f-]{36}$/)
      expect(readFileSync(started.paths.promptFile, 'utf8')).toContain('Implement /api/v1/messages?beta=true.')
      expect(getDevWindowBridgeStatus(stateDir)).toEqual(
        expect.objectContaining({
          state: 'running',
          lock: expect.objectContaining({ sliceId: started.lock.sliceId }),
        }),
      )
      expect(() => startDevWindowSlice(Object.freeze({ stateDir, slicePrompt: 'Start another slice.' }))).toThrow(
        'A development window slice is already running.',
      )
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('writes a done marker and keeps the bridge blocked until manager reset', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))

    try {
      const started = startDevWindowSlice(
        Object.freeze({
          stateDir,
          slicePrompt: 'Implement CPA runtime supplier OAuth bridge.',
          nowIso: '2026-05-22T00:00:00.000Z',
        }),
      )

      const done = finishDevWindowSlice(
        Object.freeze({
          stateDir,
          summary: 'Implemented bridge contract and tests.',
          checks: Object.freeze(['npm test -- --run tests/unit/cpa-router-oauth.test.ts', 'npm run typecheck']),
          nowIso: '2026-05-22T00:30:00.000Z',
        }),
      )

      expect(done.marker).toEqual({
        schemaVersion: 1,
        marker: 'DEV_WINDOW_SLICE_DONE',
        sliceId: started.lock.sliceId,
        completedAt: '2026-05-22T00:30:00.000Z',
        summary: 'Implemented bridge contract and tests.',
        checks: ['npm test -- --run tests/unit/cpa-router-oauth.test.ts', 'npm run typecheck'],
      })
      expect(getDevWindowBridgeStatus(stateDir)).toEqual(
        expect.objectContaining({
          state: 'done',
          done: expect.objectContaining({ sliceId: started.lock.sliceId }),
        }),
      )
      expect(() => startDevWindowSlice(Object.freeze({ stateDir, slicePrompt: 'Start next slice too early.' }))).toThrow(
        'Previous development window slice is done but not reset by the manager.',
      )

      resetDevWindowBridge(stateDir)
      expect(getDevWindowBridgeStatus(stateDir)).toEqual({ state: 'idle' })
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('rejects malformed CLI options instead of shifting flag values silently', () => {
    expect(() => parseDevWindowBridgeCliOptions(['--prompt', '--tmux-target', 'everyones-api:dev.0'])).toThrow(
      'Missing value for --prompt.',
    )
    expect(() => parseDevWindowBridgeCliOptions(['--summmary', 'done'])).toThrow('Unknown option: --summmary')
    expect(() => parseDevWindowBridgeCliOptions(['unexpected'])).toThrow('Unknown argument: unexpected')
    expect(() => parseDevWindowBridgeCliOptions(['--prompt', 'one', '--prompt', 'two'])).toThrow(
      'Duplicate option: --prompt',
    )
    expect(() => parseDevWindowBridgeCliOptions(['--prompt', 'one', '--prompt-file', 'prompt.md'])).toThrow(
      'Pass either --prompt or --prompt-file, not both.',
    )
  })

  test('rejects unsafe custom state directories and symlinked state artifacts', () => {
    const stateParentDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-parent-'))
    const targetDir = join(stateParentDir, 'target')
    const symlinkDir = join(stateParentDir, 'state-link')
    const symlinkParentDir = join(stateParentDir, 'state-parent-link')

    try {
      expect(() =>
        startDevWindowSlice(
          Object.freeze({
            stateDir: '/etc/everyones-api-dev-window-state',
            slicePrompt: 'Do not write outside the approved bridge state base.',
          }),
        ),
      ).toThrow('stateDir must be inside the Claude dev-window bridge base directory.')

      mkdirSync(targetDir)
      symlinkSync(targetDir, symlinkDir)
      expect(() =>
        startDevWindowSlice(
          Object.freeze({
            stateDir: symlinkDir,
            slicePrompt: 'Do not follow symlinked state directories.',
          }),
        ),
      ).toThrow('State directory must not be a symlink.')

      symlinkSync(targetDir, symlinkParentDir)
      expect(() =>
        startDevWindowSlice(
          Object.freeze({
            stateDir: join(symlinkParentDir, 'nested'),
            slicePrompt: 'Do not follow symlinked state directory parents.',
          }),
        ),
      ).toThrow('State directory path must not contain symlinks.')
    } finally {
      rmSync(stateParentDir, { recursive: true, force: true })
    }
  })

  test('rejects corrupted lock marker JSON instead of trusting type assertions', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))

    try {
      writeFileSync(join(stateDir, 'dev-window.lock.json'), JSON.stringify({ schemaVersion: 1, status: 'running' }))

      expect(() => getDevWindowBridgeStatus(stateDir)).toThrow('Invalid development window lock file.')
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('sends prompt to one tmux target using argument arrays and stdin', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))
    const events: Array<{ type: 'command'; command: string; args: readonly string[]; stdin?: string } | { type: 'wait' }> = []
    const runCommand: RunCommand = (command, args, stdin) => {
      events.push({ type: 'command', command, args, stdin })
    }
    const waitForPromptPasteSettle = () => {
      events.push({ type: 'wait' })
    }

    try {
      startDevWindowSlice(
        Object.freeze({
          stateDir,
          slicePrompt: 'Implement one serial slice.',
          tmuxTarget: 'everyones-api:dev.0',
          runCommand,
          waitForPromptPasteSettle,
        }),
      )

      expect(events).toHaveLength(4)
      expect(events[0]).toMatchObject({
        type: 'command',
        command: 'tmux',
        args: ['load-buffer', '-b', 'everyones-api-dev-window-prompt', '-'],
      })
      expect(events[0]?.type === 'command' ? events[0].stdin : undefined).toContain('Implement one serial slice.')
      expect(events[1]).toEqual({
        type: 'command',
        command: 'tmux',
        args: ['paste-buffer', '-b', 'everyones-api-dev-window-prompt', '-t', 'everyones-api:dev.0'],
      })
      expect(events[2]).toEqual({ type: 'wait' })
      expect(events[3]).toEqual({
        type: 'command',
        command: 'tmux',
        args: ['send-keys', '-t', 'everyones-api:dev.0', 'Enter'],
      })
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('rejects tmux targets with unsafe selectors before delivery', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))
    const commands: Array<{ command: string; args: readonly string[]; stdin?: string }> = []
    const runCommand: RunCommand = (command, args, stdin) => {
      commands.push({ command, args, stdin })
    }

    try {
      expect(() =>
        startDevWindowSlice(
          Object.freeze({
            stateDir,
            slicePrompt: 'Implement one serial slice.',
            tmuxTarget: 'claude-dev:0.0 2.1.147',
            runCommand,
          }),
        ),
      ).toThrow('tmuxTarget must use session:window.pane with safe characters.')
      expect(commands).toHaveLength(0)
      expect(getDevWindowBridgeStatus(stateDir)).toEqual({ state: 'idle' })
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('rolls back state files when tmux prompt delivery fails', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'claude-dev-window-'))
    const runCommand: RunCommand = (_command, args) => {
      if (args.includes('paste-buffer')) {
        throw new Error('tmux target unavailable')
      }
    }

    try {
      expect(() =>
        startDevWindowSlice(
          Object.freeze({
            stateDir,
            slicePrompt: 'Implement one serial slice.',
            tmuxTarget: 'everyones-api:dev.0',
            runCommand,
          }),
        ),
      ).toThrow('tmux target unavailable')
      expect(getDevWindowBridgeStatus(stateDir)).toEqual({ state: 'idle' })
      expect(existsSync(join(stateDir, 'dev-window.lock.json'))).toBe(false)
      expect(existsSync(join(stateDir, 'dev-window-prompt.md'))).toBe(false)
    } finally {
      rmSync(stateDir, { recursive: true, force: true })
    }
  })

  test('exposes package scripts for manager loop bridge commands', () => {
    const packageJson = readPackageJson()

    expect(packageJson.scripts?.['claude:dev-window:start']).toBe('tsx scripts/claude-dev-window-bridge.ts start')
    expect(packageJson.scripts?.['claude:dev-window:finish']).toBe('tsx scripts/claude-dev-window-bridge.ts finish')
    expect(packageJson.scripts?.['claude:dev-window:status']).toBe('tsx scripts/claude-dev-window-bridge.ts status')
    expect(packageJson.scripts?.['claude:dev-window:reset']).toBe('tsx scripts/claude-dev-window-bridge.ts reset')
  })
})
