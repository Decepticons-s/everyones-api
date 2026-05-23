import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

interface PackageJson {
  scripts?: Record<string, string>
}

function readDockerCompose(): string {
  return readFileSync(join(process.cwd(), 'docker-compose.yml'), 'utf8')
}

function readDockerComposeLaunchSmokeScript(): string {
  return readFileSync(join(process.cwd(), 'scripts/docker-compose-launch-smoke.sh'), 'utf8')
}

function readCPARouterDockerfile(): string {
  return readFileSync(join(process.cwd(), 'services/cpa-router/Dockerfile'), 'utf8')
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as PackageJson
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
    const sidecarBlock = getServiceBlock(composeText, 'sidecar')

    expect(sidecarBlock).toContain('- "${SIDECAR_BIND_HOST:-127.0.0.1}:9090:9090"')
    expect(cpaRouterBlock).toContain('      context: .')
    expect(cpaRouterBlock).toContain('      dockerfile: services/cpa-router/Dockerfile')
    expect(cpaRouterBlock).toContain('    expose:\n      - "8080"')
    expect(cpaRouterBlock).not.toMatch(/\n    ports:/)
    expect(cpaRouterBlock).toContain('CPA_ROUTER_INTERNAL_BEARER_TOKEN: ${CPA_ROUTER_INTERNAL_BEARER_TOKEN:?must be set}')
    const cpaRouterDockerfile = readCPARouterDockerfile()
    expect(cpaRouterDockerfile).toContain('touch /var/lib/everyones-cpa/auth/config.yaml')
    expect(cpaRouterDockerfile).toContain('chmod 600 /var/lib/everyones-cpa/auth/config.yaml')
    expect(appBlock).toContain('- "${APP_BIND_HOST:-127.0.0.1}:${APP_PORT:-3000}:3000"')
    expect(appBlock).toContain('CLIPROXY_SIDECAR_BASE_URL: http://sidecar:9090')
    expect(appBlock).toContain(
      'CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: https://auth.openai.com,https://claude.ai,https://accounts.google.com,http://localhost:9090/auth/callback,http://localhost:9090/callback,http://localhost:9090/oauth2callback',
    )
    expect(appBlock).not.toContain('CLIPROXY_AUTHORIZATION_URL_ALLOWLIST: https://auth.openai.com,https://claude.ai,https://accounts.google.com,http://localhost:9090\n')
    expect(appBlock).toContain('CPA_ROUTER_BASE_URL: http://cpa-router:8080')
    expect(appBlock).toContain('CPA_ROUTER_INTERNAL_BEARER_TOKEN: ${CPA_ROUTER_INTERNAL_BEARER_TOKEN:?must be set}')
    expect(appBlock).toMatch(/\n      cpa-router:\n        condition: service_healthy/)
  })

  test('defines a launch smoke workflow for app, cpa-router, postgres, and redis', () => {
    const packageJson = readPackageJson()
    const smokeScript = readDockerComposeLaunchSmokeScript()

    expect(packageJson.scripts?.['docker:smoke']).toBe('scripts/docker-compose-launch-smoke.sh')
    expect(smokeScript).toContain('services=(postgres redis cpa-router app)')
    expect(smokeScript).toContain('docker compose -f "$compose_file" config --services')
    expect(smokeScript).toContain('docker compose -f "$compose_file" up --build --wait "${services[@]}"')
    expect(smokeScript).toContain('docker compose -f "$compose_file" down --remove-orphans')
  })

  test('waits for the app marketplace readiness endpoint during compose smoke', () => {
    const composeText = readDockerCompose()
    const appBlock = getServiceBlock(composeText, 'app')

    expect(appBlock).toContain('    healthcheck:\n      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/ready >/dev/null"]')
    expect(appBlock).toContain('      interval: 10s')
    expect(appBlock).toContain('      timeout: 5s')
    expect(appBlock).toContain('      retries: 12')
  })
})
