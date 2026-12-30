import path from 'node:path';
import { defineConfig, mergeConfig, type ConfigEnv, type UserConfig } from 'vite';
import app from '../../../vite.config.ts';

// The program's own settings on another port and with its own cache.
export default defineConfig(async (env) => {
  const settings = app as UserConfig | ((env: ConfigEnv) => UserConfig | Promise<UserConfig>);
  return mergeConfig(typeof settings === 'function' ? await settings(env) : settings, {
    root: path.resolve(import.meta.dirname, '../../..'),
    cacheDir: path.resolve(import.meta.dirname, '../../../node_modules/.cache/vite-gallery'),
    server: { port: 5287, strictPort: true },
    optimizeDeps: { entries: ['src/ui/gallery/index.html'] },
  });
});
