import { defineConfig } from 'vitest/config';

// The rules behind the screens, without a browser. What needs one is in web/e2e.
export default defineConfig({
  root: import.meta.dirname,
  resolve: { dedupe: ['react', 'react-dom', 'react-router-dom'] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    pool: 'forks',
    maxWorkers: 4,
    // Some start the whole server on a database in memory.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
