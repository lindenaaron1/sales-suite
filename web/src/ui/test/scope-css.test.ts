// A stylesheet is kept inside its own wrapper (build/scope-css.ts): tested on small samples.
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { scopeCss, scopeFor, scopeSelector, scopeSelectors, type CssScope } from '../../../build/scope-css';

const ONE = 'web/src/one/styles.css';
const TWO = 'web/src/two/styles.css';
const SCOPES: CssScope[] = [{ fileEndsWith: ONE, wrapper: '.one-area' }, { fileEndsWith: TWO, wrapper: '.two-area' }];
const run = (css: string, from: string) => postcss([scopeCss(SCOPES)]).process(css, { from }).root;

describe('one selector', () => {
  it('goes inside the wrapper', () => {
    expect(scopeSelector('.card', '.w')).toBe('.w .card');
    expect(scopeSelector('a:hover', '.w')).toBe('.w a:hover');
    expect(scopeSelector('*', '.w')).toBe('.w *');
    expect(scopeSelector('td button', '.w')).toBe('.w td button');
    expect(scopeSelector('input:not([type="checkbox"])', '.w')).toBe('.w input:not([type="checkbox"])');
  });

  it('html, body and :root become the wrapper itself', () => {
    expect(scopeSelector('html', '.w')).toBe('.w');
    expect(scopeSelector('body', '.w')).toBe('.w');
    expect(scopeSelector(':root', '.w')).toBe('.w');
    expect(scopeSelector(':where(html)', '.w')).toBe('.w');
    expect(scopeSelector('html body', '.w')).toBe('.w');
    expect(scopeSelector('body .card', '.w')).toBe('.w .card');
    expect(scopeSelector('body.printing a', '.w')).toBe('.w.printing a');
    expect(scopeSelectors(['html', 'body'], '.w')).toEqual(['.w']);
  });

  it('does not mistake a class or an element that starts the same way', () => {
    expect(scopeSelector('.body', '.w')).toBe('.w .body');
    expect(scopeSelector('.body.html img', '.w')).toBe('.w .body.html img');
    expect(scopeSelector('bodybuilder', '.w')).toBe('.w bodybuilder');
  });

  it('leaves a selector that is already inside alone', () => {
    expect(scopeSelector('.w .card', '.w')).toBe('.w .card');
    expect(scopeSelector('.w', '.w')).toBe('.w');
    expect(scopeSelector('.wide', '.w')).toBe('.w .wide');
  });
});

describe('one stylesheet', () => {
  it('rewrites only the files that are named', () => {
    expect(scopeFor('C:\\work\\web\\src\\one\\styles.css', SCOPES)?.wrapper).toBe('.one-area');
    expect(scopeFor(`C:/work/${TWO}?direct`, SCOPES)?.wrapper).toBe('.two-area');
    expect(scopeFor('C:/work/web/src/shell.css', SCOPES)).toBeUndefined();
    expect(scopeFor('C:/work/web/src/one/fonts.css', SCOPES)).toBeUndefined();
    expect(scopeFor(undefined, SCOPES)).toBeUndefined();
    const shell = '.topbar { color: red } html, body { margin: 0 }';
    expect(run(shell, 'C:/work/web/src/shell.css').toString()).toBe(shell);
  });

  it('keeps animation steps, media rules and page rules whole', () => {
    const css = '@keyframes slide { from { left: 0 } 50% { left: 5px } to { left: 9px } } @media print { body { color: #000 } .topbar { display: none } } @page { margin: 0.5in } .x { animation: slide 1s }';
    const out = run(css, `C:/work/${ONE}`).toString();
    expect(out).toContain('@keyframes slide { from { left: 0 } 50% { left: 5px } to { left: 9px } }');
    expect(out).toContain('@media print { .one-area { color: #000 } .one-area .topbar { display: none } }');
    expect(out).toContain('@page { margin: 0.5in }');
    expect(out).toContain('.one-area .x { animation: slide 1s }');
  });
});
