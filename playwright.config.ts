import { defineConfig, devices } from '@playwright/test'

const e2ePort = 3107
const baseURL = `http://127.0.0.1:${e2ePort}`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: {
    command: `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:65432/everyones_api REDIS_URL=redis://127.0.0.1:6380 AUTH_SESSION_SECRET=${'a'.repeat(32)} npm run dev -- --hostname 127.0.0.1 --port ${e2ePort}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
