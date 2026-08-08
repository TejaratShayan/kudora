import { defineConfig, devices } from '@playwright/test';

import { requiredUrl } from './support/pending.js';

/**
 * Kudora end-to-end configuration.
 *
 * ── STATUS ───────────────────────────────────────────────────────────────────
 * The two journeys under ./tests are SKELETONS. Neither the API nor the web app
 * exists yet (they are being built in parallel), so every journey currently fails
 * with an explicit "NOT IMPLEMENTED YET" naming the missing piece. That is
 * deliberate — see support/pending.ts.
 *
 * ── RUNNING, ONCE THE APPS EXIST ─────────────────────────────────────────────
 *   pnpm add -Dw @playwright/test          # not installed yet; see the report
 *   pnpm exec playwright install chromium
 *   pnpm exec playwright test --config e2e/playwright.config.ts
 *
 * ── DATABASE ─────────────────────────────────────────────────────────────────
 * These journeys move real coins, so they must NEVER run against the seeded dev
 * database. Point the API at TEST_DATABASE_URL (kudora_test) before starting it.
 * The integration suite in apps/api/test owns that database and truncates it, so
 * do not run both at the same time.
 *
 * ── WEB SERVERS ──────────────────────────────────────────────────────────────
 * `webServer` is intentionally NOT configured yet: pointing it at a script that
 * does not exist produces a confusing timeout instead of a clear failure. Add both
 * servers here when `pnpm --filter @kudora/api dev` and `pnpm --filter @kudora/web
 * dev` are real, so a developer can run the suite with one command.
 */
const WEB_URL = requiredUrl('WEB_URL', 'http://localhost:5173');

export default defineConfig({
  testDir: './tests',
  outputDir: './.artifacts',
  fullyParallel: false, // the journeys share one database
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0, // a money journey that only passes on retry is a bug, not a flake
  timeout: 60_000,
  expect: { timeout: 10_000 },

  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: './.report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: './.report' }]],

  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // Persian-first deployment: the default browser context matches production
    // users, so RTL layout bugs show up in the journeys rather than in review.
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
  },

  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    // The café flow happens on a phone at a counter; it is not a nice-to-have.
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
});
