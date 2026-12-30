import { defineConfig } from 'vitest/config'
// Some tests write, pack and unpack folders. A busy computer needs far longer for that than the usual five seconds.
export default defineConfig({ test: { include: ['test/*.test.ts'], maxWorkers: 4, testTimeout: 60_000, hookTimeout: 60_000 } })
