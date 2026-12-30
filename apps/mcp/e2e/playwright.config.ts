import { defineConfig } from '@playwright/test';

// What an AI built through the tools, in a real browser: npm run build, then npm run test:browser. It needs the same database server as the other end-to-end tests.
export default defineConfig({
  testDir: '.', testMatch: '**/*.browser.ts', outputDir: '../node_modules/.cache/browser-tests', workers: 1, timeout: 180_000, expect: { timeout: 20_000 }, forbidOnly: !!process.env['CI'], reporter: 'list',
  use: { channel: process.env['CI'] ? undefined : 'chrome', viewport: { width: 1440, height: 900 }, locale: 'en-US' },
});
