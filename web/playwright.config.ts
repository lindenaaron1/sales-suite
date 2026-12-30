import path from 'node:path';
import { defineConfig } from '@playwright/test';

// The program itself in a browser: npm run build, then npm run test:browser. It needs a PostgreSQL server on this computer,
// named in CRM_TEST_POSTGRES. With PICTURES=<folder> it takes a picture of every page instead of testing.
// With TEST_PROGRAM=<the installed program> the same tests open that one. Then they need no build and no database server,
// but the address 127.0.0.1:4620 has to be free.
const pictures = !!process.env.PICTURES;
const installed = !!process.env.TEST_PROGRAM;

export default defineConfig({
  testDir: 'e2e',
  testIgnore: pictures ? [] : ['ui/**', 'pictures/**'],
  ...(pictures && { testMatch: 'pictures/**/*.spec.ts' }),
  outputDir: path.resolve(import.meta.dirname, '../node_modules/.cache/browser-tests'),
  globalSetup: path.resolve(import.meta.dirname, 'e2e/support/set-up.ts'),
  // One heavy page at a time: the tests measure and drag.
  workers: 1,
  // The installed program takes longer to open and to close, which some tests do in the middle.
  timeout: installed ? 240_000 : 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { channel: process.env.CI ? undefined : 'chrome', viewport: { width: 1440, height: 900 }, trace: 'off', actionTimeout: 15_000 },
});
