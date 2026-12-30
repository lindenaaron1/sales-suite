import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { scopeCss } from '../../../build/scope-css';
import { ICON_NAMES } from '../icons/names';

const ui = path.resolve(import.meta.dirname, '..');
const web = path.resolve(ui, '../..');
const read = (file: string): string => readFileSync(file, 'utf8');
const filesIn = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));

describe('the stylesheet', () => {
  it('is the design system itself and asks for no file from elsewhere', () => {
    const css = read(path.join(ui, 'vendor/design-system.css'));
    for (const s of ['.slds-button_neutral', '.slds-modal__container', '.slds-path__item']) expect(css).toContain(s);
    expect(css).not.toMatch(/url\((?!["']?(?:data:|#))/);
  });
  it('and the pictures are the files that were compared with the originals', () => {
    const known = JSON.parse(read(path.join(ui, 'vendor/sha256.json'))) as Record<string, string>;
    for (const [file, hash] of Object.entries(known)) expect(createHash('sha256').update(readFileSync(path.join(ui, 'vendor', file))).digest('hex'), file).toBe(hash);
    expect(filesIn(path.join(ui, 'vendor/pictures')).length).toBe(3);
  });
  it('keeps every one of our rules inside .sf-area', async () => {
    const styles = path.join(ui, 'styles');
    for (const name of readdirSync(styles).filter((f) => f.endsWith('.css') && f !== 'index.css')) {
      const index = path.join(styles, 'index.css');
      const out = await postcss([scopeCss([{ fileEndsWith: 'src/ui/styles/index.css', wrapper: '.sf-area' }])]).process(read(path.join(styles, name)), { from: index });
      out.root.walkRules((rule) => {
        if (rule.parent?.type === 'atrule' && /keyframes/.test((rule.parent as postcss.AtRule).name)) return;
        for (const s of rule.selectors) expect(s, `${name}: ${s}`).toMatch(/\.sf-area/);
      });
    }
  });
  it('uses only tokens that exist', () => {
    const css = filesIn(path.join(ui, 'styles')).filter((f) => f.endsWith('.css')).map(read).join('\n');
    const known = new Set([...css.matchAll(/(--sf-[\w-]+)\s*:/g)].map((m) => m[1]!));
    const used = new Set([...css.matchAll(/var\((--sf-[\w-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((t) => !known.has(t))).toEqual([]);
  });
});

describe('the files around it', () => {
  it('has icon symbols that are whole and unchanged', () => {
    const known = JSON.parse(read(path.join(ui, 'vendor/icons/sha256.json'))) as Record<string, string>;
    const found: Record<string, string> = {};
    for (const set of Object.keys(ICON_NAMES)) for (const m of read(path.join(ui, `vendor/icons/${set}.svg`)).matchAll(/<symbol\b[^>]*?\bid="([^"]+)"[\s\S]*?<\/symbol>/g)) found[`${set}:${m[1]}`] = createHash('sha256').update(m[0]).digest('hex');
    expect(found).toEqual(known);
    expect(Object.keys(found).sort()).toEqual(Object.entries(ICON_NAMES).flatMap(([s, names]) => names.map((n) => `${s}:${n}`)).sort());
  });
  it('keeps the gallery out of the build: nothing outside its folder imports it', () => {
    const inside = path.join(ui, 'gallery') + path.sep;
    for (const file of filesIn(path.join(web, 'src')).filter((f) => /\.(?:ts|tsx)$/.test(f) && !f.startsWith(inside) && !f.includes(`${path.sep}test${path.sep}`))) expect(read(file), file).not.toMatch(/from ['"][^'"]*gallery/);
    expect(read(path.join(web, 'vite.config.ts'))).not.toContain('gallery');
  });
  it('fetches nothing: components take their data as props', () => {
    for (const file of filesIn(ui).filter((f) => /\.(?:ts|tsx)$/.test(f) && !f.includes(`${path.sep}test${path.sep}`))) expect(read(file), file).not.toMatch(/\bfetch\(|XMLHttpRequest|localStorage/);
  });
});
