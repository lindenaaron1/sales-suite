import { defineConfig } from '@playwright/test'

// Tests of the installed program. PROGRAM is the path of the installed .exe or .app; without it the unpacked build is used.
export default defineConfig({ testDir: '.', testMatch: '*.spec.ts', workers: 1, timeout: 240_000, expect: { timeout: 20_000 }, reporter: 'list', outputDir: '../test-results' })
