import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

function readDockerCompose(): string {
  return readFileSync(join(process.cwd(), 'docker-compose.yml'), 'utf8')
}

function getServiceBlock(composeText: string, serviceName: string): string {
  const lines = composeText.split('\n')
  const startIndex = lines.findIndex((line) => line === `  ${serviceName}:`)
  if (startIndex < 0) {
    throw new Error(`Service not found: ${serviceName}`)
  }

  const endIndex = lines.findIndex((line, index) => index > startIndex && /^  [A-Za-z0-9_-]+:$/.test(line))
  return lines.slice(startIndex, endIndex < 0 ? lines.length : endIndex).join('\n')
}

describe('docker compose embedded cpa-router wiring', () => {
  test('keeps cpa-router internal-only and routes app streaming traffic to it through service DNS', () => {
    const composeText = readDockerCompose()
    const cpaRouterBlock = getServiceBlock(composeText, 'cpa-router')
    const appBlock = getServiceBlock(composeText, 'app')

    expect(cpaRouterBlock).toContain('    expose:\n      - "8080"')
    expect(cpaRouterBlock).not.toMatch(/\n    ports:/)
    expect(cpaRouterBlock).toContain('CPA_ROUTER_INTERNAL_BEARER_TOKEN: ${CPA_ROUTER_INTERNAL_BEARER_TOKEN}')
    expect(appBlock).toContain('CLIPROXY_SIDECAR_BASE_URL: http://sidecar:9090')
    expect(appBlock).toContain('CPA_ROUTER_BASE_URL: http://cpa-router:8080')
    expect(appBlock).toContain('CPA_ROUTER_INTERNAL_BEARER_TOKEN: ${CPA_ROUTER_INTERNAL_BEARER_TOKEN}')
    expect(appBlock).toMatch(/\n      cpa-router:\n        condition: service_healthy/)
  })
})
