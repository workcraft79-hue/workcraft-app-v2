import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3110';
const useLocalServer = !process.env.PLAYWRIGHT_BASE_URL;

// Lets automated tests pass Vercel Deployment Protection on Preview URLs.
// The secret is read from the environment and is never written to the repo.
const vercelBypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const extraHTTPHeaders: Record<string, string> = vercelBypassSecret
  ? {
      'x-vercel-protection-bypass': vercelBypassSecret,
      'x-vercel-set-bypass-cookie': 'true',
    }
  : {};

export default defineConfig({
  testDir: './tests/browser',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL,
    extraHTTPHeaders,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  ...(useLocalServer
    ? {
        webServer: {
          command: 'DISABLE_HMR=true DEFAULT_APP_PORT=3110 npm run dev -- --port 3110',
          url: 'http://127.0.0.1:3110',
          reuseExistingServer: false,
          timeout: 60_000,
        },
      }
    : {}),
});