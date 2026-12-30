import type { Platform, RecordChange, RunContext, SaveHook } from '@sales-suite/platform';

/** The same tags and attributes as the editor on the screen (`web/src/ui/components/rich-text.tsx`). */
const TAGS = new Set([
  'p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'ul', 'ol', 'li', 'a', 'img', 'span', 'font', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'tbody', 'thead', 'tr', 'td', 'th', 'hr', 'code', 'pre', 'sub', 'sup',
]);
const EMPTY = new Set(['br', 'img', 'hr']);
/** What is inside these is not text for a reader, so it goes with the tag. */
const WITH_CONTENT = new Set(['script', 'style', 'title', 'textarea', 'iframe', 'noscript', 'noembed', 'noframes', 'xmp', 'template', 'svg', 'math', 'object', 'select', 'head']);

const isLength = (v: string): boolean => /^\d{1,4}%?$/.test(v);
const isCount = (v: string): boolean => /^\d{1,2}$/.test(v);
const isLink = (v: string): boolean => /^(https?:\/\/|mailto:)[^\s]+$/i.test(v) || /^\/(?![/\\])[^\s\\]*$/.test(v);
const isPicture = (v: string): boolean => /^https:\/\/[^\s]+$/i.test(v) || /^data:image\/(png|gif|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(v) || /^\/api\/crm\/(files\/[A-Za-z0-9]{15,18}\/content|notes\/pictures\/[0-9a-f-]{36})$/.test(v);

type Check = (value: string) => boolean;
const EVERYWHERE: Readonly<Record<string, Check>> = { align: (v) => /^(left|center|right|justify)$/i.test(v) };
const ATTRIBUTES: Readonly<Record<string, Readonly<Record<string, Check>>>> = {
  a: { href: isLink },
  img: { src: isPicture, alt: (v) => v.length <= 500, width: isLength, height: isLength },
  font: { color: (v) => /^(#[0-9a-f]{3,8}|[a-z]{1,30}|rgb\([\d\s,]{1,20}\))$/i.test(v), face: (v) => /^[\w ,'-]{1,200}$/.test(v), size: (v) => /^[+-]?[1-7]$/.test(v) },
  table: { width: isLength }, td: { colspan: isCount, rowspan: isCount, width: isLength }, th: { colspan: isCount, rowspan: isCount, width: isLength },
};

/** The name ends where the rest begins, so there is one way only to read a text. With two, a long text without a ">" would take hours. */
const TAG = /<(\/?)([a-zA-Z][^\s/<>]*)((?:[\s/](?:"[^"]*"|'[^']*'|[^'"<>])*)?)>/y;
/** After so many "<" that begin no tag the rest is text: each of them may have been read up to the end. */
const MOST_BROKEN = 100;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', colon: ':', sol: '/', tab: '\t', newline: '\n', lpar: '(', rpar: ')' };

export function decoded(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));?/gi, (whole, hex?: string, number?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? whole;
    const code = hex ? Number.parseInt(hex, 16) : Number(number);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const attribute = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** An entity that is one already stays as it is; every other mark that could start markup becomes text. */
const text = (value: string): string => value.replace(/&(?!(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,30});)/gi, '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function attributesOf(tag: string, source: string): string {
  const kept = new Map<string, string>();
  for (const [, name, ...values] of source.matchAll(ATTRIBUTE)) {
    const key = name!.toLowerCase();
    // eslint-disable-next-line no-control-regex -- browsers skip these inside an address, so `java\tscript:` must not pass
    const value = decoded(values.find((v) => v !== undefined) ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    const align = key === 'style' ? /text-align:\s*(left|center|right|justify)/i.exec(value)?.[1] : undefined;
    if (align) kept.set('align', align.toLowerCase());
    else if (!kept.has(key) && Object.hasOwn({ ...EVERYWHERE, ...ATTRIBUTES[tag] }, key) && { ...EVERYWHERE, ...ATTRIBUTES[tag] }[key]!(value)) kept.set(key, value);
  }
  if (tag === 'a' && kept.has('href')) {
    kept.set('target', '_blank');
    kept.set('rel', 'noopener noreferrer');
  }
  return [...kept].map(([key, value]) => ` ${key}="${attribute(value)}"`).join('');
}

/**
 * HTML that a person sent, with only what the editor can make. Nothing is passed through: every tag, attribute and text
 * is written again from what was understood, and what is left open is closed, so the result can't break out of its place.
 */
export function cleanHtml(html: string): string {
  const out: string[] = [];
  const open: string[] = [];
  /** How many of each are open, so that the list need not be searched for every end of a tag. */
  const count = new Map<string, number>();
  let at = 0;
  let broken = 0;
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next === -1) {
      out.push(text(html.slice(at)));
      break;
    }
    out.push(text(html.slice(at, next)));
    at = next;
    if (/^<[!?]/.test(html.slice(at, at + 2))) {
      const comment = html.startsWith('<!--', at);
      const end = html.indexOf(comment ? '-->' : '>', at + 2);
      at = end === -1 ? html.length : end + (comment ? 3 : 1);
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(html);
    if (!match) {
      if (++broken > MOST_BROKEN) {
        out.push(text(html.slice(at)));
        break;
      }
      out.push('&lt;');
      at += 1;
      continue;
    }
    at = TAG.lastIndex;
    const [, slash, name, rest] = match as unknown as [string, string, string, string];
    const tag = name.toLowerCase();
    if (WITH_CONTENT.has(tag)) {
      if (!slash) at = afterClosing(html, tag, at);
    } else if (!TAGS.has(tag)) continue;
    else if (EMPTY.has(tag)) {
      if (!slash) out.push(`<${tag}${attributesOf(tag, rest)}>`);
    } else if (!slash) {
      open.push(tag);
      count.set(tag, (count.get(tag) ?? 0) + 1);
      out.push(`<${tag}${attributesOf(tag, rest)}>`);
    } else if (count.get(tag)) {
      let last;
      do {
        last = open.pop()!;
        count.set(last, count.get(last)! - 1);
        out.push(`</${last}>`);
      } while (last !== tag);
    }
  }
  return out.concat(open.reverse().map((tag) => `</${tag}>`)).join('');
}

function afterClosing(html: string, tag: string, from: number): number {
  const closing = new RegExp(`</${tag}(?=[\\s/>])[^<>]*>`, 'gi');
  closing.lastIndex = from;
  return closing.exec(html) ? closing.lastIndex : html.length;
}

/** The words of it, for an e-mail's plain-text part and for one-line summaries. */
export function textOfHtml(html: string): string {
  return decoded(cleanHtml(html).replace(/<br>|<hr>|<\/(?:p|div|li|h[1-6]|tr|blockquote|pre)>/g, '\n').replace(/<[^>]*>/g, ''))
    .replaceAll('\u00a0', ' ').split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Cleans every rich-text field on its way into the database, whichever route it comes through.
 */
export function cleanRichText(designs: () => Pick<Platform['designs'], 'list'>): SaveHook {
  const changed = ({ old, record }: RecordChange, field: string): boolean => record.values[field] !== (old?.values[field] ?? null);
  // Read inside the save's own transaction. `records.describe` takes a second connection, which may never come.
  const richFields = async (ctx: RunContext, object: string): Promise<readonly string[]> =>
    (await designs().list(ctx, { kind: 'field', object })).filter(({ body }) => /^(html|richtext)$/i.test(String(body['type']))).map(({ name }) => name.slice(name.indexOf('.') + 1));
  return {
    name: 'Safe rich text',
    async beforeSaveMany(ctx: RunContext, changes) {
      if (ctx.source === 'migration') return;
      const known = new Map<string, readonly string[]>();
      for (const change of changes) {
        const { values } = change.record;
        if (!Object.values(values).some((v) => typeof v === 'string' && /[<>&]/.test(v))) continue;
        const names = known.get(change.object) ?? await richFields(ctx, change.object);
        known.set(change.object, names);
        for (const name of names) {
          const value = values[name];
          if (typeof value === 'string' && changed(change, name)) values[name] = cleanHtml(value);
        }
      }
    },
  };
}
