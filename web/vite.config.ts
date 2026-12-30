import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { scopeCss } from './build/scope-css.ts';
import { licences } from './src/ui/build/licences.ts';

const repo = path.resolve(import.meta.dirname, '..');

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), licences()],
  resolve: { dedupe: ['react', 'react-dom', 'react-router-dom', 'react-router', 'dompurify'] },
  css: { postcss: { plugins: [scopeCss([{ fileEndsWith: 'src/ui/styles/index.css', wrapper: '.sf-area' }])] } },
  build: { target: 'es2022', sourcemap: false, outDir: path.resolve(repo, 'dist/web'), emptyOutDir: true, assetsDir: 'assets' },
  server: {
    host: '127.0.0.1',
    port: 4621,
    fs: { allow: [repo] },
    // The server takes requests only from its own address, so the page's address is replaced on the way.
    proxy: { '/api': { target: `http://127.0.0.1:${process.env['API_PORT'] ?? '4620'}`, changeOrigin: true, headers: { origin: `http://127.0.0.1:${process.env['API_PORT'] ?? '4620'}` } } },
  },
});
