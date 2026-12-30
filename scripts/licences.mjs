// The licence texts of the packages that the program holds.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The folder of the package a bundled file comes from; null for the program's own files. */
function packageOf(input) {
  const at = input.lastIndexOf('node_modules/');
  if (at < 0) return null;
  const [first, second] = input.slice(at + 'node_modules/'.length).split('/');
  return input.slice(0, at) + `node_modules/${first.startsWith('@') ? `${first}/${second}` : first}`;
}

/** The folders of the packages that a workspace needs while it runs, with everything those need. For bundles that another tool makes. */
export function packagesOf(root, workspace) {
  const found = new Set();
  const visit = (folder) => {
    const { dependencies = {} } = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
    for (const name of Object.keys(dependencies)) {
      // As Node looks for it: beside the package that asks, then further up.
      for (let at = folder; ; at = dirname(at)) {
        const place = join(at, 'node_modules', name);
        if (existsSync(join(root, place, 'package.json'))) {
          const key = place.replaceAll('\\', '/');
          if (!name.startsWith('@sales-suite/') && !found.has(key)) { found.add(key); visit(place); }
          break;
        }
        if (at === '.') throw new Error(`${name} is not installed.`);
      }
    }
  };
  visit(workspace);
  return [...found].map((folder) => `${folder}/`);
}

const read = (...file) => readFileSync(join(...file), 'utf8').replaceAll('\r\n', '\n').trim();

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * The licence of a package that ships no licence file: the text in its README when it stands there with its copyright line,
 * else the standard text with its author as the holder. A licence without a standard text here stops the build.
 */
export function textWithoutFile(folder, pkg) {
  const readme = existsSync(folder) ? readdirSync(folder).find((f) => /^readme/i.test(f)) : undefined;
  const part = readme && /^#+ *licen[cs]e.*\n([\s\S]*?)(?=^#+ |(?![\s\S]))/im.exec(read(folder, readme))?.[1];
  if (part && /copyright \(c\)/i.test(part) && /permission (is hereby granted|to use, copy)/i.test(part) && /as is/i.test(part)) return part.replaceAll('&lt;', '<').replaceAll('&gt;', '>').trim();
  if (pkg.license !== 'MIT') throw new Error(`${pkg.name} ${pkg.version} ships no licence text (${pkg.license ?? 'no licence named'}). Add its text to scripts/licences.mjs.`);
  const author = String((typeof pkg.author === 'string' ? pkg.author : pkg.author?.name) ?? '').replace(/\s*[<(].*$/, '').trim();
  return `MIT License\n\nCopyright (c) ${author || `the authors of ${pkg.name}`}\n\n${MIT}`;
}

/** Notices of others that stand only in the code of a package: the first comment of this file. */
const INSIDE = { '@fastify/deepmerge': 'index.js' };
export function noticeInside(folder, name) {
  if (!INSIDE[name]) return [];
  const comment = /^(?:'use strict';?\s*)?((?:\/\/.*\n)+)/.exec(`${read(folder, INSIDE[name])}\n`)?.[1] ?? '';
  if (!/\(c\) \d{4}/i.test(comment)) throw new Error(`No notice found at the start of ${INSIDE[name]} of ${name}. Look at INSIDE in scripts/licences.mjs.`);
  return [comment.replace(/^\/\/ ?/gm, '').trim()];
}

/** One text with every package once, by name. Fails when a package brings no licence text and none is known. */
export function licenceTexts(root, inputs) {
  const folders = [...new Set(inputs.map(packageOf).filter((f) => f !== null))];
  const packages = folders.map((folder) => {
    const pkg = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
    const { name, version, license } = pkg;
    const files = readdirSync(join(root, folder)).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f)).sort();
    const texts = files.length ? files.map((f) => read(root, folder, f)) : [textWithoutFile(join(root, folder), pkg)];
    const text = [...texts, ...noticeInside(join(root, folder), name)].join('\n\n');
    return { key: `${name} ${version}`, license: typeof license === 'string' ? license : 'see below', text };
  }).sort((a, b) => a.key.localeCompare(b.key, 'en'));
  const own = join(root, 'LICENSE');
  const line = '-'.repeat(80);
  return [
    ...(existsSync(own) ? [`Sales Suite\n${line}\n${readFileSync(own, 'utf8').replaceAll('\r\n', '\n').trim()}`] : []),
    ...packages.map((p) => `${p.key} (${p.license})\n${line}\n${p.text}`),
  ].join('\n\n\n') + '\n';
}
