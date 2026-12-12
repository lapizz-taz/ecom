import { defineConfig } from '@playwright/test';

// End-to-end tests at the spec's phone size. Uses the Chromium that ships with this machine's
// Playwright; set PW_CHROMIUM to point at another binary.
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  // The room server can be slow on its very first request after starting.
  expect: { timeout: 10_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 360, height: 740 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    trace: 'off',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [{ name: 'phone', use: { browserName: 'chromium' } }],
  // The web app (built, served by vite preview) and the room server (wrangler dev) for the
  // online tests.
  webServer: [
    {
      command: 'npm run build && npm run preview',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: 'npm run dev --prefix ../server',
      url: 'http://localhost:8787/health',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
