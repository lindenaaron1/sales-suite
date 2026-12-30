import { defineConfig } from 'vitest/config';

// Each world starts a database of its own, which takes a while on a slow computer.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 180_000 } });
