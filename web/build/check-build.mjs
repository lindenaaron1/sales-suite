// Runs after "vite build". Looks through every finished file and stops with an error when one links to an outside font or
// script, or holds a style that would reach outside its own area.
// A test may name another folder to look through: node web/build/check-build.mjs <folder>.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const dist = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(import.meta.dirname, '../../dist/web');
const OUTSIDE = [/https?:\/\/fonts\.(googleapis|gstatic)\.com/i, /<script[^>]+src=["']https?:\/\//i, /<link[^>]+href=["']https?:\/\//i];
const NEEDED = ['index.html', 'logo.svg', 'assets/licences.txt'];

/** "a, b:is(c, d)" -> ["a", "b:is(c, d)"] */
function selectors(rule) {
  const found = [''];
  let depth = 0;
  for (const c of rule) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) found.push('');
    else found[found.length - 1] += c;
  }
  return found;
}

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(full);
  }
};
const problems = NEEDED.filter((name) => !existsSync(path.join(dist, name))).map((name) => `${name} is missing`);
if (existsSync(dist)) walk(dist);

const sizes = [];
for (const file of files) {
  const rel = path.relative(dist, file).replace(/\\/g, '/');
  if (!/\.(js|css|html)$/.test(rel)) continue;
  const text = readFileSync(file, 'utf8');
  sizes.push([rel, statSync(file).size]);
  for (const re of OUTSIDE) if (re.test(text)) problems.push(`${rel}: links to an outside font or script (${re})`);
  if (rel.endsWith('.css')) {
    const rules = text.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]*\.slds-[^{}]*(?=\{)/g) ?? [];
    const loose = rules.flatMap(selectors).find((one) => one.includes('.slds-') && !/\.(sf|dl|lb|fb|dt|rp|ob|lv|st)-/.test(one.slice(0, one.indexOf('.slds-'))));
    if (loose) problems.push(`${rel}: holds a style outside .sf-area (${loose.trim().slice(0, 80)})`);
  }
}
if (problems.length > 0) {
  console.error('check-build: this build must not be used.');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
sizes.sort((a, b) => b[1] - a[1]);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`check-build: ${sizes.length} files, ${kb(sizes.reduce((sum, [, n]) => sum + n, 0))} in all (before compression). The largest:`);
for (const [rel, n] of sizes.slice(0, 6)) console.log(`  ${kb(n).padStart(10)}  ${rel}`);
console.log('check-build: no outside font or script, every style in its own area.');
