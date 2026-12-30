// Keeps a stylesheet inside its own area of the page: every rule of a named file only applies inside a wrapper class, and
// html, body and :root become the wrapper itself.
import type { AtRule, Plugin, Root, Rule } from 'postcss';

export interface CssScope {
  /** How the stylesheet's path ends, with forward slashes, for example "src/ui/styles/index.css". */
  readonly fileEndsWith: string;
  /** The wrapper selector, for example ".sf-area". */
  readonly wrapper: string;
}

const ROOTS = /^(?:html\s+body|html|body|:root|:where\(html\))(?=$|[\s>+~.:#[])/;

/** One selector, rewritten to live inside the wrapper. Pure, so it can be tested without a build. */
export function scopeSelector(selector: string, wrapper: string): string {
  const s = selector.trim();
  if (s === '') return s;
  if (s === wrapper || s.startsWith(`${wrapper} `) || s.startsWith(`${wrapper}.`) || s.startsWith(`${wrapper}:`) || s.startsWith(`${wrapper}>`)) return s;
  const m = ROOTS.exec(s);
  if (m) return `${wrapper}${s.slice(m[0].length)}`;
  return `${wrapper} ${s}`;
}

/** A list of selectors rewritten, without repeats (html, body both become the wrapper). */
export function scopeSelectors(selectors: readonly string[], wrapper: string): string[] {
  return [...new Set(selectors.map((s) => scopeSelector(s, wrapper)))];
}

const normal = (file: string | undefined): string => (file ?? '').replace(/\\/g, '/').replace(/[?#].*$/, '').toLowerCase();

/** Which scope, if any, a stylesheet falls under. */
export function scopeFor(file: string | undefined, scopes: readonly CssScope[]): CssScope | undefined {
  const f = normal(file);
  return f === '' ? undefined : scopes.find((s) => f.endsWith(s.fileEndsWith.toLowerCase()));
}

const insideKeyframes = (rule: Rule): boolean => {
  for (let p = rule.parent; p; p = p.parent as typeof p) {
    if (p.type === 'atrule' && /keyframes$/i.test((p as AtRule).name)) return true;
  }
  return false;
};

export function scopeCss(scopes: readonly CssScope[]): Plugin {
  return {
    postcssPlugin: 'scope-css',
    Once(root: Root) {
      const scope = scopeFor(root.source?.input.file, scopes);
      if (!scope) return;
      root.walkRules((rule) => {
        if (insideKeyframes(rule)) return; // "from", "to" and "50%" are steps, not selectors
        rule.selectors = scopeSelectors(rule.selectors, scope.wrapper);
      });
    },
  };
}
