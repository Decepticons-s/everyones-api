import { describe, expect, test, vi } from 'vitest'

import {
  readGatewayClientCliSmokeEnv,
  runGatewayClientCliSmoke,
  sanitizeGatewayClientCliSmokeError,
  serializeGatewayClientCliSmokeResult,
  type GatewayClientCliSmokeCommandRunner,
} from '../../scripts/gateway-client-cli-smoke'

const baseEnv = Object.freeze({
  BUYER_BASE_URL: 'https://gateway.example.com/api/v1/',
  BUYER_API_KEY: 'eak_sensitive_buyer_key_for_test',
  SMOKE_MODEL: 'gpt-5.5',
})

describe('gateway client cli smoke script', () => {
  test('runs real Codex and Claude command shapes and serializes without leaking the buyer key', async () => {
    const calls: Array<Readonly<{ command: string; args: readonly string[]; input?: string; env?: NodeJS.ProcessEnv }>> = []
    const runCommand = vi.fn<GatewayClientCliSmokeCommandRunner>(async (command, args, options) => {
      calls.push(Object.freeze({ command, args, input: options.input, env: options.env }))

      if (command === 'codex' && args.join(' ') === 'login --with-api-key') {
        expect(options.input).toBe(`${baseEnv.BUYER_API_KEY}\n`)
        expect(options.env?.OPENAI_API_KEY).toBe(baseEnv.BUYER_API_KEY)
        expect(options.env?.CODEX_HOME).toBeTruthy()
        return Object.freeze({ stdout: 'logged in', stderr: '' })
      }

      if (command === 'codex' && args[0] === 'exec') {
        expect(args).toEqual(['exec', '--json', '--skip-git-repo-check', 'Reply with exactly: gateway-ok'])
        expect(options.env?.OPENAI_API_KEY).toBe(baseEnv.BUYER_API_KEY)
        return Object.freeze({
          stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"gateway-ok"}}\n',
          stderr: '',
        })
      }

      if (command === 'claude') {
        expect(args).toEqual([
          '--bare',
          '--setting-sources',
          'local',
          '--model',
          'gpt-5.5',
          '--output-format',
          'json',
          '-p',
          'Reply with exactly: gateway-ok',
        ])
        expect(options.env?.ANTHROPIC_BASE_URL).toBe('https://gateway.example.com/api/v1')
        expect(options.env?.ANTHROPIC_API_KEY).toBe(baseEnv.BUYER_API_KEY)
        return Object.freeze({
          stdout: JSON.stringify({ type: 'result', subtype: 'success', result: 'gateway-ok' }),
          stderr: '',
        })
      }

      throw new Error(`unexpected command ${command} ${args.join(' ')}`)
    })

    const result = await runGatewayClientCliSmoke({ env: readGatewayClientCliSmokeEnv(baseEnv), runCommand })
    const serialized = serializeGatewayClientCliSmokeResult(result)

    expect(result).toEqual({
      status: 'ok',
      checks: [
        { name: 'codex-cli-responses', status: 'ok', matchedExpectedText: true },
        { name: 'claude-code-messages', status: 'ok', matchedExpectedText: true },
      ],
      limitation: 'Text-turn client smoke only; tool calls and tool_use/tool_result loops are not validated.',
    })
    expect(calls.map((call) => call.command)).toEqual(['codex', 'codex', 'claude'])
    expect(serialized).not.toContain(baseEnv.BUYER_API_KEY)
    expect(serialized).not.toContain('OPENAI_API_KEY')
    expect(serialized).not.toContain('ANTHROPIC_API_KEY')
  })

  test('can target Claude Code only for machines without Codex CLI', async () => {
    const runCommand = vi.fn<GatewayClientCliSmokeCommandRunner>(async (command) => {
      expect(command).toBe('claude')
      return Object.freeze({
        stdout: JSON.stringify({ type: 'result', subtype: 'success', result: 'gateway-ok' }),
        stderr: '',
      })
    })

    const result = await runGatewayClientCliSmoke({
      env: readGatewayClientCliSmokeEnv({
        ...baseEnv,
        GATEWAY_CLIENT_SMOKE_TARGETS: 'claude',
      }),
      runCommand,
    })

    expect(result.checks).toEqual([{ name: 'claude-code-messages', status: 'ok', matchedExpectedText: true }])
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  test('redacts exact and token-shaped secrets from command failures', () => {
    const error = sanitizeGatewayClientCliSmokeError(
      new Error(`bad key ${baseEnv.BUYER_API_KEY} and eak_other_secret plus api key in logs`),
      [baseEnv.BUYER_API_KEY],
    )

    expect(error.message).not.toContain(baseEnv.BUYER_API_KEY)
    expect(error.message).not.toContain('eak_other_secret')
    expect(error.message).toContain('[REDACTED]')
  })
})
