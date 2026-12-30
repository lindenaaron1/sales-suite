import type { ReactNode } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { addressLines, Avatar, Icon, mapHref, RichText, telHref, webHref, type Address } from '../../ui';
import { useSession } from '../api/context';
import { useLinks } from '../nav/context';
import { Closed, isClosed } from './closed';
import { partsOfField } from './draft';
import { mayMail, objectOfId, typeOf } from './kinds';
import { isHtml } from './words';

const FLAG = /<img[^>]*flag_(red|green|yellow)\.gif[^>]*>/i;

/** The flag pictures of a formula's IMAGE(), drawn here. */
function Flag({ color, label }: { readonly color: string; readonly label: string }) {
  return (
    <svg className={`dl-flag dl-flag_${color}`} viewBox="0 0 12 12" width="12" height="12" role="img" aria-label={label}><path d="M2 0h1v12H2z" className="dl-flag-pole" /><path d="M3 1h8L9 4l2 3H3z" /></svg>
  );
}

export function HtmlValue({ html, calls }: { readonly html: string; readonly calls?: boolean }) {
  const flag = FLAG.exec(html);
  if (!flag) return <RichText html={html} className="dl-html" calls={calls} />;
  const alt = /alt="([^"]*)"/i.exec(flag[0])?.[1] ?? '';
  return <span className="dl-flagged"><Flag color={flag[1]!.toLowerCase()} label={alt} /> <RichText html={`${html.slice(0, flag.index)}${html.slice(flag.index + flag[0].length)}`.trim()} className="dl-html" calls={calls} /></span>;
}

const withBreaks = (text: string): ReactNode => (text.includes('\n') ? <span className="dl-long-text">{text}</span> : text);

/** A value without the design of its field: one read through a lookup, or a column that brings its own. The server took out the call links that may not be there. */
export function PathValue({ record, path, short = true }: { readonly record: RecordView; readonly path: string; readonly short?: boolean }): ReactNode {
  const text = record.display[path] ?? '';
  if (isClosed(text)) return <Closed />;
  return isHtml(record, path) ? <HtmlValue html={text} calls /> : short ? text : withBreaks(text);
}

export function addressOf(record: RecordView, field: Pick<FieldDef, 'name' | 'type'>): Address {
  const [street, city, state, postalCode, country] = partsOfField(field).map((p) => (typeof record.values[p] === 'string' ? (record.values[p] as string) : null));
  return { street, city, state, postalCode, country };
}

const WEB_ADDRESS = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/;
/** Web addresses in a long text can be clicked. An e-mail address in it stays text: e-mail starts from the Email window. */
function withLinks(text: string): ReactNode {
  return text.split(WEB_ADDRESS).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part));
}

/** A person with the small round picture, and when they did it. */
export function Person({ name, href, at }: { readonly name: string; readonly href?: string; readonly at?: string }) {
  return <span className="dl-by"><Avatar name={name} size="x-small" /><span>{href ? <a className="dl-lookup" href={href}>{name}</a> : name}{at && `, ${at}`}</span></span>;
}
/** The time that belongs to Created By and Last Modified By. */
export const timeBeside = (record: RecordView, field: string): string | undefined => ({ CreatedById: record.display['CreatedDate'], LastModifiedById: record.display['LastModifiedDate'] })[field];

export interface FieldValueProps {
  readonly field: FieldDef;
  /** The field's name, or a path through a lookup. */
  readonly path?: string;
  readonly record: RecordView;
  /** One line: in a table's cell or the header. */
  readonly short?: boolean;
}

/** Links, a tick box, an address with its map, formatted text. */
export function FieldValue({ field, path = field.name, record, short = false }: FieldValueProps): ReactNode {
  const session = useSession();
  const links = useLinks();
  const value = record.values[path] ?? null;
  const text = record.display[path] ?? (value === null || typeof value === 'boolean' ? '' : String(value));
  const type = typeOf(field);
  if (type === 'boolean') {
    return <span className={value === true ? 'dl-tick dl-tick_on' : 'dl-tick'} role="img" aria-label={value === true ? 'True' : 'False'}>{value === true && <Icon name="utility:check" size="xx-small" />}</span>;
  }
  if (type === 'address') {
    const address = addressOf(record, field);
    const lines = addressLines(address);
    if (!lines.length) return text;
    const href = mapHref(address);
    const content = short ? [address.city, address.state].filter(Boolean).join(', ') || lines.join(', ') : lines.map((l) => <span key={l} className="dl-line">{l}</span>);
    return href ? <a href={href} target="_blank" rel="noreferrer">{content}</a> : content;
  }
  if (text === '') return '';
  if (field.htmlFormatted || type === 'richtext') return <HtmlValue html={text} calls={type !== 'richtext'} />;
  switch (type) {
    case 'reference': {
      if (isClosed(text)) return <Closed />;
      const object = typeof value === 'string' ? objectOfId(session, value) : undefined;
      if (object === 'User' && !short) return <Person name={text} href={links.record(object, String(value))} at={timeBeside(record, path)} />;
      return object && typeof value === 'string' ? <a className={short ? undefined : 'dl-lookup'} href={links.record(object, value)}>{text}</a> : text;
    }
    case 'url': {
      const href = webHref(text);
      return href ? <a href={href} target="_blank" rel="noreferrer">{text}</a> : text;
    }
    // A click opens the Email window (LinkCatcher). The record stands behind the link, not a mailto: address, so that every e-mail starts from that window.
    case 'email': return mayMail(record, path) ? <a href={links.record(record.object, record.id)} data-mail={text}>{text}</a> : text;
    case 'phone': {
      const href = telHref(text);
      return href ? <a href={href}>{text}</a> : text;
    }
    case 'textarea': case 'longtextarea': return short ? text : <span className="dl-long-text">{withLinks(text)}</span>;
    default: return short ? text : withBreaks(text);
  }
}
