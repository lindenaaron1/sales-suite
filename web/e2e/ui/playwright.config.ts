import path from 'node:path';
import { defineConfig } from '@playwright/test';

// The page with every part of the look (src/ui/gallery). It needs no server.
const PORT = 5287;

export default defineConfig({
  testDir: '.',
  outputDir: path.resolve(import.meta.dirname, '../../../node_modules/.cache/ui-tests'),
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, channel: process.env.CI ? undefined : 'chrome', viewport: { width: 1440, height: 900 }, trace: 'off' },
  webServer: { command: 'npx vite -c src/ui/gallery/vite.config.ts', cwd: path.resolve(import.meta.dirname, '../..'), url: `http://localhost:${PORT}/src/ui/gallery/index.html`, reuseExistingServer: false, timeout: 60_000 },
});
