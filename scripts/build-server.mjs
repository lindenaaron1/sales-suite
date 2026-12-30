// Builds the server into dist/server: one file, with the files it reads while it runs beside it. Nothing else is needed but Node.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { licenceTexts, packagesOf } from './licences.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'server');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['apps/sales/src/main.ts'],
  outfile: join(out, 'server.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22', minifySyntax: true, legalComments: 'none', metafile: true, logLevel: 'warning',
  define: { SALES_SUITE_VERSION: JSON.stringify(version) },
  // The database for tests, and an optional driver that `pg` only uses when somebody installs it.
  external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'pg-native'],
  // Some packages inside still use `require`.
  banner: { js: "import { createRequire as createRequireHere } from 'node:module';\nconst require = createRequireHere(import.meta.url);" },
});

const beside = {
  'migrations/platform': 'packages/platform/src/db/migrations',
  'migrations/automation': 'packages/platform/src/automation/migrations',
  'migrations/reports': 'packages/platform/src/reports/migrations',
  'migrations/import-export': 'packages/platform/src/import-export/migrations',
  'migrations/sales': 'apps/sales/src/server/migrations',
  seed: 'apps/sales/seed',
};
for (const [to, from] of Object.entries(beside)) cpSync(join(root, from), join(out, to), { recursive: true });

// Of the whole program: the server, the pages and the AI connection.
const others = ['.', 'apps/mcp'].filter((folder) => existsSync(join(root, folder, 'package.json'))).flatMap((folder) => packagesOf(root, folder));
writeFileSync(join(out, 'licences.txt'), licenceTexts(root, [...Object.keys(metafile.inputs), ...others]));
const [file] = Object.values(metafile.outputs);
console.log(`dist/server/server.mjs: ${Math.round(file.bytes / 1024)} kB, version ${version}`);
