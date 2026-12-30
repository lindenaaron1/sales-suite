/**
 * HYPERLINK, IMAGE and BR leave marks in the text, and the marks become tags at the very end, after everything else was
 * escaped, so text from a record can never become a tag.
 */
export const MARK = {
  linkUrl: '\x01', linkTarget: '\x02', linkText: '\x03', linkEnd: '\x04',
  imageUrl: '\x05', imageAlt: '\x06', imageHeight: '\x07', imageEnd: '\x08', imageWidth: '\x0e', imageSizeEnd: '\x0f',
  lineBreak: '\x10',
} as const;

const MARKS = Object.values(MARK).join('');
const ANY_MARK = new RegExp(`[${MARKS}]`, 'g');

const TAGS: readonly (readonly [string, string])[] = [
  [MARK.linkUrl, '<a href="'], [MARK.linkTarget, '" target="'], [MARK.linkText, '">'], [MARK.linkEnd, '</a>'],
  [MARK.imageUrl, '<img src="'], [MARK.imageAlt, '" alt="'], [MARK.imageHeight, '" style="height:'],
  [MARK.imageWidth, 'px; width:'], [MARK.imageSizeEnd, 'px;" border="0"/>'], [MARK.imageEnd, '" border="0"/>'],
  [MARK.lineBreak, '<br>'],
];

const ESCAPES: readonly (readonly [string, string])[] = [
  ['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;'],
];

export function stripMarkup(text: string): string {
  return text.replace(ANY_MARK, '');
}

export function escapeHtml(text: string): string {
  return ESCAPES.reduce((all, [from, to]) => all.replaceAll(from, to), text);
}

export function markupToHtml(text: string): string {
  return TAGS.reduce((all, [from, to]) => all.replaceAll(from, to), escapeHtml(text));
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

/** The words of a value that is HTML (a link formula, rich text). */
export function withoutTags(html: string): string {
  return html.replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name]!).trim();
}

const code = (char: string): string => `chr(${char.charCodeAt(0)})`;
const literal = (text: string): string => `'${text.replaceAll("'", "''")}'`;

export function stripMarkupSql(sql: string): string {
  const all = [...MARKS].map((c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join('');
  return `translate(${sql}, E'${all}', '')`;
}

export function markupToHtmlSql(sql: string): string {
  const escaped = ESCAPES.reduce((all, [from, to]) => `replace(${all}, ${literal(from)}, ${literal(to)})`, sql);
  return TAGS.reduce((all, [from, to]) => `replace(${all}, ${code(from)}, ${literal(to)})`, escaped);
}

/** A script address in a link would run in the reader's session, so it is left out. */
const SCRIPT_URL = /^(?:javascript|vbscript|data):/i;

export function safeUrl(url: string | null): string {
  if (url === null) return '';
  // Browsers skip spaces and control characters inside a scheme.
  return SCRIPT_URL.test(url.replace(/[\x01-\x20]/g, '')) ? '' : url;
}

export function safeUrlSql(url: string): string {
  return `(CASE WHEN regexp_replace(${url}, E'[\\x01-\\x20]', '', 'g') ~* '^(javascript|vbscript|data):' THEN '' ELSE COALESCE(${url}, '') END)`;
}
