import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3110';
const useLocalServer = !process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: './tests/browser',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL,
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
