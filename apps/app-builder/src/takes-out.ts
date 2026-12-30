import type { Json, JsonObject } from '@sales-suite/platform';
import { parseFormula } from '@sales-suite/platform/formula';

type Ast = NonNullable<ReturnType<typeof parseFormula>['ast']>;

/** Words for people: an address in them is only read. */
const ONLY_WORDS: ReadonlySet<string> = new Set(['description', 'label', 'masterLabel', 'inlineHelpText', 'summary']);
/** A text up to the next space, quote or bracket. A merge field in it counts as one letter, whatever stands inside. */
const PIECE = /(?:[^\s"'<>{]|\{(?!!)|\{![^{}]*\})+/g;
const MERGE = /\{!([^{}]*)\}/g;
const SITE = /https?:\/\/([\w.-]+(?::\d+)?)/i;
const MOST_NAMED = 8;

interface Found { readonly sites: Set<string>; readonly fields: Set<string> }

/**
 * A formula, a button or a link in a text can put values of a record into an address outside the program, which gets them when somebody
 * clicks. One sentence that says where it leads and what goes along, or null. An address that is a field as a whole is that field's own.
 */
export function takesOut(body: JsonObject): string | null {
  const found: Found = { sites: new Set(), fields: new Set() };
  look(body, '', found);
  if (found.fields.size === 0) return null;
  const fields = [...found.fields];
  const more = fields.length - MOST_NAMED;
  return `A click opens ${found.sites.size ? [...found.sites].slice(0, 3).join(' or ') : 'an address'} outside Sales Suite and takes along what these hold: ${fields.slice(0, MOST_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
}

function look(value: Json, key: string, found: Found): void {
  if (Array.isArray(value)) for (const one of value) look(one, key, found);
  else if (typeof value === 'object' && value !== null) for (const [inner, one] of Object.entries(value)) look(one, inner, found);
  else if (typeof value === 'string' && !ONLY_WORDS.has(key)) {
    if (value.includes('{!')) inText(value, key === 'url', found);
    else if (/["']/.test(value) && /\/\/|HYPERLINK/i.test(value)) inFormula(value, found);
  }
}

function inText(text: string, isAddress: boolean, found: Found): void {
  for (const [, formula] of text.matchAll(MERGE)) inFormula(formula!, found);
  for (const { 0: piece, index } of isAddress ? [Object.assign([text.trim()], { index: 0 })] : text.matchAll(PIECE)) {
    const merges = [...piece!.matchAll(MERGE)];
    if (merges.length === 0 || merges[0]![0] === piece) continue;
    const isLink = isAddress || /\bhref\s*=\s*["']?$/i.test(text.slice(Math.max(0, index - 40), index));
    // Before it there can be a bracket or a word: "(https://example.com/{!Id})".
    if (!SITE.test(piece!) && !(isLink && !/^\/(?!\/)/.test(piece!))) continue;
    add(piece!, merges.flatMap(([, formula]) => { const { ast } = parseFormula(formula!); return ast ? fieldsOf(partsOf(ast, () => undefined)) : []; }), found);
  }
}

function inFormula(source: string, found: Found): void {
  const { ast } = parseFormula(source);
  if (!ast) return;
  const addresses: Ast[] = [];
  // What a link shows stays in the program, but there can be a link in it again.
  const onLink = ([address, ...shown]: readonly Ast[]): void => {
    if (address && address.kind !== 'field') addresses.push(address);
    for (const one of shown) partsOf(one, onLink);
  };
  const all = partsOf(ast, onLink);
  if (textsOf(all).some((t) => SITE.test(t) || /^\s*\/\//.test(t))) add(textsOf(all).join(' '), fieldsOf(all), found);
  for (const address of addresses) {
    const parts = partsOf(address, () => undefined);
    const [first = '', ...rest] = textsOf(parts);
    // A page of the program, or the mail and telephone program with nothing but the field.
    if (/^\/(?!\/)/.test(first) && !rest.some((t) => SITE.test(t)) || (/^(mailto|tel):$/i.test(first) && rest.length === 0)) continue;
    add([first, ...rest].join(' '), fieldsOf(parts), found);
  }
}

/** Every part of a formula, but what an IF or a CASE only asks about. A link is given to `onLink`, and a picture is left out: the pages load none from outside. */
function partsOf(ast: Ast, onLink: (args: readonly Ast[]) => void): readonly Ast[] {
  switch (ast.kind) {
    case 'call': {
      const name = ast.name.toUpperCase();
      if (name === 'HYPERLINK') { onLink(ast.args); return []; }
      if (name === 'IMAGE') return [];
      return (name === 'IF' || name === 'CASE' ? ast.args.slice(1) : ast.args).flatMap((arg) => partsOf(arg, onLink));
    }
    case 'binary': return [...partsOf(ast.left, onLink), ...partsOf(ast.right, onLink)];
    case 'unary': return partsOf(ast.arg, onLink);
    default: return [ast];
  }
}
const fieldsOf = (parts: readonly Ast[]): readonly string[] => parts.flatMap((part) => (part.kind === 'field' ? [part.path] : []));
const textsOf = (parts: readonly Ast[]): readonly string[] => parts.flatMap((part) => (part.kind === 'text' ? [part.value] : []));

function add(address: string, fields: readonly string[], found: Found): void {
  // Words that the program itself holds are no value of anybody.
  const values = fields.filter((path) => !/^\$(Label|Setup|Api)\./i.test(path));
  if (values.length === 0) return;
  for (const path of values) found.fields.add(path);
  const site = SITE.exec(address)?.[1];
  if (site) found.sites.add(site);
}
