import { defineConfig } from 'vitest/config';

// These start the built program on a database of its own. `npm run build` comes first, and a PostgreSQL 16 at MCP_TEST_POSTGRES.
export default defineConfig({ test: { include: ['e2e/**/*.e2e.ts'], testTimeout: 180_000, hookTimeout: 240_000, maxWorkers: 2 } });
