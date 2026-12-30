import { rests } from './limits.js';
import type { OpenFile } from './table.js';
import { decodeText, tooLarge, unzipEntry } from './zip.js';

/** One row of a sheet or one shared text; Excel allows 16,384 cells of 32,767 characters, real files stay far below. */
const MAX_ELEMENT = 8_000_000;

/** Each `<tag ...>...</tag>` of an XML file in a zip, one at a time. The tag must not hold another of its name. */
export async function* elements(open: OpenFile, path: string, tag: string, maxBytes?: number): AsyncGenerator<string> {
  const start = new RegExp(`<${tag}(?=[\\s>/])`, 'g');
  const close = `</${tag}>`;
  let text = '';
  /** The end of the first element is known not to be before this place, so a long one is searched only once. */
  let searched = 0;
  const rest = rests();
  for await (const piece of decodeText(unzipEntry(open(), path, maxBytes))) {
    text += piece;
    let from = 0;
    for (;;) {
      const pause = rest();
      if (pause) await pause;
      start.lastIndex = from;
      const found = start.exec(text);
      if (!found) {
        // The end of the text may be the first half of the next tag.
        from = Math.max(from, text.length - tag.length - 2);
        break;
      }
      from = found.index;
      const openEnd = text.indexOf('>', from);
      if (openEnd < 0) break;
      const isEmpty = text.charCodeAt(openEnd - 1) === 47;
      const closed = isEmpty ? openEnd : text.indexOf(close, Math.max(openEnd, searched));
      if (closed < 0) {
        searched = Math.max(text.length - close.length, 0);
        break;
      }
      const end = isEmpty ? openEnd + 1 : closed + close.length;
      yield text.slice(from, end);
      from = end;
      searched = 0;
    }
    text = text.slice(from);
    searched = Math.max(searched - from, 0);
    if (text.length > MAX_ELEMENT) throw tooLarge();
  }
}

/**
 * Each `<tag ...>` in a piece of XML, with its attributes and what it holds. It goes through the text once: with one
 * pattern for the whole element, a file full of tags that are never closed would keep the server busy for hours.
 */
export function* tags(xml: string, tag: string): Generator<{ readonly attributes: string; readonly content: string }> {
  const start = new RegExp(`<${tag}(?=[\\s>/])([^<>]*)>`, 'g');
  const close = `</${tag}>`;
  for (let found = start.exec(xml); found; found = start.exec(xml)) {
    const attributes = found[1]!;
    if (attributes.endsWith('/')) {
      yield { attributes: attributes.slice(0, -1), content: '' };
      continue;
    }
    const from = start.lastIndex;
    const end = xml.indexOf(close, from);
    if (end < 0) return;
    yield { attributes, content: xml.slice(from, end) };
    start.lastIndex = end + close.length;
  }
}

export function firstTag(xml: string, tag: string): { readonly attributes: string; readonly content: string } | undefined {
  for (const found of tags(xml, tag)) return found;
  return undefined;
}

/** The text of a shared or inline string, whose parts may each have their own look. */
export function richText(xml: string): string {
  let text = '';
  for (const { content } of tags(withoutReadings(xml), 't')) text += content;
  return unescapeXml(text);
}

/** `<rPh>` holds reading aids for Asian texts, not part of the value. */
function withoutReadings(xml: string): string {
  let text = '';
  let at = 0;
  for (;;) {
    const from = xml.indexOf('<rPh', at);
    const end = from < 0 ? -1 : xml.indexOf('</rPh>', from);
    if (end < 0) return text + xml.slice(at);
    text += xml.slice(at, from);
    at = end + '</rPh>'.length;
  }
}

export function attribute(attributes: string, name: string): string | undefined {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];
  return found === undefined ? undefined : unescapeXml(found);
}

/** `A` for 0, `AB` for 27. */
export function columnLetters(index: number): string {
  let text = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + ((n - 1) % 26)) + text;
  return text;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function unescapeXml(text: string): string {
  const plain = !text.includes('&') ? text : text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
  // Excel writes characters that XML can't hold as _x000D_.
  return plain.includes('_x') ? plain.replace(/_x([0-9A-F]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : plain;
}

// Everything XML 1.0 has no place for, and halves of characters that lost their other half.
const FORBIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export function escapeXml(text: string): string {
  return text.replace(/_(?=x[0-9A-F]{4}_)/gi, '_x005F_').replace(FORBIDDEN, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
