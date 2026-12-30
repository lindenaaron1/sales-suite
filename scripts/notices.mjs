// Writes THIRD_PARTY_NOTICES.md from what the last build put into the program. Run it after a package has changed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const parts = { 'the server': 'dist/server/licences.txt', 'the pages': 'dist/web/assets/licences.txt', 'the AI connection': 'dist/mcp-licences.txt' };
const there = Object.keys(parts).filter((part) => existsSync(join(root, parts[part])));
if (!there.includes('the server')) throw new Error('Run "npm run build" first.');
// The program's own licence is in LICENSE. A package that several parts hold stands here once.
const texts = [...new Set(there.flatMap((part) => readFileSync(join(root, parts[part]), 'utf8').replace(/\r\n/g, '\n').replace(/^Sales Suite\n-+\n[\s\S]*?\n\n\n(?=\S+ \S+ \()/, '').split(/\n\n\n(?=\S+ \S+ \()/).map((text) => text.trim())))];
const whole = `# Third-party notices

Sales Suite holds the software below. Each part keeps its own licence. The running program shows the same texts at
\`/assets/licences.txt\`. This file is made by \`npm run notices\` after a build.

\`\`\`text
${texts.join('\n\n\n')}
\`\`\`
`;
// The design files of the pages are no packages: their notices stand beside them, and have to be here word for word.
const beside = 'web/src/ui/vendor/licences.txt';
if (existsSync(join(root, beside)) && !whole.includes(readFileSync(join(root, beside), 'utf8').replace(/\r\n/g, '\n').trim())) {
  throw new Error(`The texts of ${beside} are not in the notices word for word. Build the pages ("npm run build") and run this again.`);
}
writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), whole);
console.log(`THIRD_PARTY_NOTICES.md: ${texts.length} texts, from ${there.join(', ')}`);
