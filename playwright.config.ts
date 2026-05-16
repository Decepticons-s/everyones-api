import { defineConfig, devices } from '@playwright/test'

const e2ePort = 3107
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${e2ePort}`
const webServer = process.env.PLAYWRIGHT_BASE_URL
  ? undefined
  : {
      command: `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:65432/everyones_api REDIS_URL=redis://127.0.0.1:6380 AUTH_SESSION_SECRET=${'a'.repeat(32)} npm run dev -- --hostname localhost --port ${e2ePort}`,
      url: baseURL,
      reuseExistingServer: true,
      timeout: 120_000,
    }

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer,
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
