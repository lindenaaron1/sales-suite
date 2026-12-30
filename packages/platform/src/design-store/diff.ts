import type { Json, JsonObject } from '../contracts.js';
import type { BodyChange } from './types.js';

const MAX_CHANGES = 200;
/** So much of a text is shown. */
const MAX_TEXT = 500;
/** What stays in front of the first difference when the start of a text is left out. */
const LEAD_IN = 60;

/** Keys that name an item of a list in a design, best first. */
const NAME_KEYS = [
  'fullName', 'identifier', 'name', 'valueName', 'developerName', 'apiName', 'actionName', 'relatedList', 'fieldItem', 'field',
  'label', 'leftValue', 'value',
];

export function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What a person would call an item of a list; null when nothing names it. */
export function itemName(item: Json): string | null {
  if (typeof item === 'string') return item;
  if (!isObject(item)) return null;
  for (const wrapper of ['componentInstance', 'fieldInstance']) {
    const inner = item[wrapper];
    if (isObject(inner)) return itemName(inner);
  }
  for (const key of NAME_KEYS) {
    const name = item[key];
    if (typeof name === 'string' && name !== '') return name;
  }
  return null;
}

/** `layoutSections` as `Layout sections`, `LogACall` as `Log a call`. */
export function keyWords(key: string): string {
  const words = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replaceAll('_', ' ')
    .replace(/(?<= )[A-Z](?![A-Z])/g, (letter) => letter.toLowerCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function sameJson(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((k) => sameJson(a[k], b[k]));
  }
  return false;
}

/** Both sides of a change, cut to what fits a list. Of a long text the part around the first difference is shown. */
export function shownParts(before: string | null, after: string | null): { readonly before: string | null; readonly after: string | null } {
  let start = 0;
  if (before !== null && after !== null && Math.max(before.length, after.length) > MAX_TEXT) {
    while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
    start = start > MAX_TEXT / 2 ? start - LEAD_IN : 0;
  }
  const part = (whole: string | null): string | null =>
    whole && `${start > 0 ? '…' : ''}${whole.slice(start, start + MAX_TEXT)}${whole.length > start + MAX_TEXT ? '…' : ''}`;
  return { before: part(before), after: part(after) };
}

function text(value: Json | undefined): string | null {
  if (value === null || value === undefined) return null;
  const simple = isObject(value) && Object.values(value).every((v) => typeof v !== 'object' || v === null);
  return typeof value === 'string' ? value
    : simple ? Object.entries(value).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${keyWords(k)}: ${v}`).join(', ')
      : JSON.stringify(value);
}

/** How the parts of a body are called. `key` is the name that a value, or the list it is in, stands under. */
export interface Voice {
  /** Null for a level that says nothing to a person. */
  key(key: string, value: Json | undefined): string | null;
  item(name: string, item: Json, key: string): string;
  /** An item of a list in which some have no name, or two share one. */
  nth(index: number, item: Json, key: string): string;
  /** The whole text: it is compared before it is cut. */
  text(value: Json | undefined, key: string): string | null;
}

const PLAIN: Voice = { key: keyWords, item: (name) => name, nth: (index) => `#${index + 1}`, text };

/** The readable differences between two versions of a body. */
export function diffBodies(before: Json, after: Json, voice: Voice = PLAIN): BodyChange[] {
  const changes: BodyChange[] = [];
  compare(before, after, { path: [], key: '', voice }, changes);
  return changes;
}

interface Place { readonly path: readonly string[]; readonly key: string; readonly voice: Voice }
const under = (at: Place, word: string | null, key = at.key): Place => ({ ...at, key, path: word === null ? at.path : [...at.path, word] });

function compare(before: Json | undefined, after: Json | undefined, at: Place, out: BodyChange[]): void {
  if (out.length >= MAX_CHANGES || sameJson(before, after)) return;
  if (isObject(before) && isObject(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      compare(before[key], after[key], under(at, at.voice.key(key, after[key] ?? before[key]), key), out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    compareLists(before, after, at, out);
    return;
  }
  const { path, key, voice } = at;
  const [b, a] = [voice.text(before, key), voice.text(after, key)];
  if (b === a) return;
  out.push({ path: path.join(' > '), kind: b === null ? 'added' : a === null ? 'removed' : 'changed', ...shownParts(b, a) });
}

function hasParts(item: Json): boolean {
  return isObject(item) && Object.values(item).some((v) => typeof v === 'object' && v !== null);
}

/** Names for a list's items, or null when some item has none or two share one. */
function namesOf(list: readonly Json[]): string[] | null {
  const names = list.map(itemName);
  if (names.some((n) => n === null) || new Set(names).size !== names.length) return null;
  return names as string[];
}

function compareLists(before: readonly Json[], after: readonly Json[], at: Place, out: BodyChange[]): void {
  const { path, key, voice } = at;
  const [namesBefore, namesAfter] = [namesOf(before), namesOf(after)];
  if (!namesBefore || !namesAfter) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      compare(before[i], after[i], under(at, voice.nth(i, after[i] ?? before[i]!, key)), out);
    }
    return;
  }
  const called = (item: Json, name: string): string => voice.item(name, item, key);
  // A section or a page region that got another name is still the same one: it is in the same place.
  const renamed = new Set(before.length !== after.length ? [] : namesBefore.flatMap((name, i) =>
    (!namesAfter.includes(name) && !namesBefore.includes(namesAfter[i]!) && hasParts(before[i]!) && hasParts(after[i]!) ? [i] : [])));
  for (const i of renamed) compare(before[i], after[i], under(at, called(before[i]!, namesBefore[i]!)), out);
  namesBefore.forEach((name, i) => {
    if (!renamed.has(i) && !namesAfter.includes(name)) out.push({ path: [...path, called(before[i]!, name)].join(' > '), kind: 'removed', ...shownParts(voice.text(before[i], key), null) });
  });
  namesAfter.forEach((name, i) => {
    const was = namesBefore.indexOf(name);
    if (renamed.has(i)) return;
    if (was < 0) out.push({ path: [...path, called(after[i]!, name)].join(' > '), kind: 'added', ...shownParts(null, voice.text(after[i], key)) });
    else compare(before[was], after[i], under(at, called(after[i]!, name)), out);
  });
  const kept = namesBefore.filter((n) => namesAfter.includes(n));
  const keptAfter = namesAfter.filter((n) => namesBefore.includes(n));
  if (kept.join('\n') !== keptAfter.join('\n')) {
    const inOrder = (names: readonly string[], list: readonly Json[], of: readonly string[]): string => names.map((n) => called(list[of.indexOf(n)]!, n)).join(', ');
    out.push({ path: path.join(' > '), kind: 'reordered', ...shownParts(inOrder(kept, before, namesBefore), inOrder(keptAfter, after, namesAfter)) });
  }
}

/** One line for the history feed when the person gave no words of their own. `words`: the changes as the kind's own editor calls them, if it can. */
export function summarize(changes: readonly BodyChange[], labelBefore: string, labelAfter: string, words: readonly string[] = []): string {
  const lines = words.length > 0 ? [...words] : changes.map((c) => {
    if (c.kind === 'added') return `Added ${c.path}`;
    if (c.kind === 'removed') return `Removed ${c.path}`;
    if (c.kind === 'reordered') return `Reordered ${c.path}`;
    const short = (c.before ?? '').length + (c.after ?? '').length <= 80;
    return short ? `Changed ${c.path} from "${c.before}" to "${c.after}"` : `Changed ${c.path}`;
  });
  if (labelBefore !== labelAfter) lines.unshift(`Changed the label from "${labelBefore}" to "${labelAfter}"`);
  if (lines.length === 0) return 'Saved without changes';
  return lines.length <= 3 ? lines.join('; ') : `${lines.slice(0, 2).join('; ')}; and ${lines.length - 2} more changes`;
}
