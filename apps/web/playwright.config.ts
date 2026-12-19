import { defineConfig } from '@playwright/test';

if (!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.endsWith('_test')) {
  throw new Error('Use a dedicated seeded _test database');
}
const baseURL = 'http://localhost:3599';
export default defineConfig({
  testDir: './test',
  outputDir: './node_modules/.phase4-tests',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 15000 },
  use: { baseURL, channel: 'chrome', viewport: { width: 1280, height: 900 }, screenshot: 'only-on-failure' },
  webServer: [
    { command: 'node dist/main.js', cwd: '../api', url: 'http://localhost:4599/api/v1/health/ready',
      env: { NODE_ENV: 'test', API_PORT: '4599', CORS_ORIGIN: baseURL, WEB_ORIGIN: baseURL,
        DEMO_MODE: 'true', ALLOW_SIMULATED_PAYMENTS: 'true', RATE_LIMIT_MAX: '1500' } },
    { command: 'node node_modules/next/dist/bin/next start -p 3599', url: baseURL },
  ],
});
