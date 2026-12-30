// Builds the connection for AI programs into one file, dist/mcp.mjs. It needs nothing beside it but Node.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { licenceTexts } from '../../../scripts/licences.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['apps/mcp/src/main.ts'],
  outfile: join(root, 'dist', 'mcp.mjs'),
  bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22', minifySyntax: true, legalComments: 'none', metafile: true, logLevel: 'warning',
  define: { SALES_SUITE_VERSION: JSON.stringify(version) },
  banner: { js: "import { createRequire as createRequireHere } from 'node:module';\nconst require = createRequireHere(import.meta.url);" },
});
// One file has to bring the licences of the packages inside along.
const plain = licenceTexts(root, Object.keys(metafile.inputs)).trimEnd();
const licences = plain.split('\n').map((line) => `// ${line}`.trimEnd()).join('\n');
const text = `${outputFiles[0].text}\n// The licences of this program and of the packages in this file.\n//\n${licences}\n`;
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'mcp.mjs'), text);
// The same as a text, for the list of all licences.
writeFileSync(join(root, 'dist', 'mcp-licences.txt'), `${plain}\n`);
console.log(`dist/mcp.mjs: ${Math.round(Buffer.byteLength(text) / 1024)} kB, version ${version}`);
