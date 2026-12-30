import { MARK, safeUrl, safeUrlSql } from '../markup.js';
import { Decimal } from '../decimal.js';
import { messages } from '../messages.js';
import type { CallCheck, FunctionSpec } from './spec.js';
import { sqlOf, type Sql } from '../sql.js';
import type { Node } from '../nodes.js';
import type { StaticType, Value } from '../types.js';

const markSql = (mark: string): string => `chr(${mark.charCodeAt(0)})`;
const orEmpty = (sql: Sql): string => (sql.notNull ? sql.text : `COALESCE(${sql.text}, '')`);
const textOf = (value: Value | undefined): string => (value ?? '') as string;

/** An address that starts with fixed text such as "https://" or "/" cannot be a script. */
function startsSafely(url: Node): boolean {
  const first = url.kind === 'call' && (url.name === '&' || url.name === '+') ? url.args[0]! : url;
  return first.kind === 'const' && /^(https?:\/\/|mailto:|tel:|\/)/i.test(String(first.value));
}

function checkUrl(call: CallCheck): StaticType {
  const url = call.args[0]!;
  const first = url.kind === 'call' && url.name === '&' ? url.args[0]! : url;
  if (first.kind === 'const' && first.value !== null && !safeUrl(String(first.value))) {
    call.fail(messages.javascript(call.owner), url);
  }
  return 'text';
}

const urlSql = (url: Sql, node: Node): string => (startsSafely(node) ? orEmpty(url) : safeUrlSql(url.text));

const HYPERLINK: FunctionSpec = {
  name: 'HYPERLINK', params: ['text', 'text', 'text'], optional: 1, result: 'text', html: true,
  check: checkUrl,
  evaluate: ([url, text, target]) =>
    `${MARK.linkUrl}${safeUrl(textOf(url))}${MARK.linkTarget}${target ?? '_blank'}${MARK.linkText}${textOf(text)}${MARK.linkEnd}`,
  sql(args, _, node) {
    const [url, text, target] = args as [Sql, Sql, Sql | undefined];
    const into = !target ? "'_blank'" : target.notNull ? target.text : `COALESCE(${target.text}, '_blank')`;
    const parts = [
      markSql(MARK.linkUrl), urlSql(url, node.args[0]!), markSql(MARK.linkTarget), into, markSql(MARK.linkText), orEmpty(text),
      markSql(MARK.linkEnd),
    ];
    return sqlOf('text', `(${parts.join(' || ')})`, args, { notNull: true });
  },
};

const IMAGE: FunctionSpec = {
  name: 'IMAGE', params: ['text', 'text', 'number', 'number'], optional: 2, result: 'text', html: true,
  check(call) {
    if (call.args.length === 3) call.fail(messages.argCount(call.owner, 4, 3));
    return checkUrl(call);
  },
  evaluate([url, alt, height, width]) {
    const start = `${MARK.imageUrl}${safeUrl(textOf(url))}${MARK.imageAlt}${textOf(alt)}`;
    if (!(height instanceof Decimal) || !(width instanceof Decimal)) return start + MARK.imageEnd;
    return `${start}${MARK.imageHeight}${height}${MARK.imageWidth}${width}${MARK.imageSizeEnd}`;
  },
  sql(args, _, node) {
    const [url, alt] = args as [Sql, Sql];
    const start = [markSql(MARK.imageUrl), urlSql(url, node.args[0]!), markSql(MARK.imageAlt), orEmpty(alt)];
    if (args.length === 2) return sqlOf('text', `(${[...start, markSql(MARK.imageEnd)].join(' || ')})`, args, { notNull: true });
    const [height, width] = args.slice(2).map((n) => `trim_scale(${n.text})::text`);
    const size = [markSql(MARK.imageHeight), height, markSql(MARK.imageWidth), width, markSql(MARK.imageSizeEnd)].join(' || ');
    return sqlOf('text', `(${start.join(' || ')} || COALESCE(${size}, ${markSql(MARK.imageEnd)}))`, args, { notNull: true });
  },
};

const BR: FunctionSpec = {
  name: 'BR', params: [], result: 'text', html: true,
  evaluate: () => MARK.lineBreak,
};

export const LINKS: readonly FunctionSpec[] = [BR, HYPERLINK, IMAGE];
