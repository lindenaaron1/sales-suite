import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import DOMPurify from 'dompurify';
import { cx } from '../core/cx';
import { moveAcross } from '../core/keys';
import type { IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { FormElement, useField, type FieldProps } from './form-element';

export type RichTextTool = 'format' | 'font' | 'size' | 'bold' | 'italic' | 'underline' | 'strikethrough' | 'color' | 'bulletedList' | 'numberedList' | 'indent' | 'outdent' | 'left' | 'center' | 'right' | 'link' | 'image' | 'clear';

const TOOLS: Partial<Record<RichTextTool, { icon: IconName; label: string; command: string; state?: boolean }>> = {
  bold: { icon: 'utility:bold', label: 'Bold', command: 'bold', state: true },
  italic: { icon: 'utility:italic', label: 'Italic', command: 'italic', state: true },
  underline: { icon: 'utility:underline', label: 'Underline', command: 'underline', state: true },
  strikethrough: { icon: 'utility:strikethrough', label: 'Strikethrough', command: 'strikeThrough', state: true },
  bulletedList: { icon: 'utility:richtextbulletedlist', label: 'Bulleted List', command: 'insertUnorderedList', state: true },
  numberedList: { icon: 'utility:richtextnumberedlist', label: 'Numbered List', command: 'insertOrderedList', state: true },
  indent: { icon: 'utility:richtextindent', label: 'Indent', command: 'indent' },
  outdent: { icon: 'utility:richtextoutdent', label: 'Outdent', command: 'outdent' },
  left: { icon: 'utility:left_align_text', label: 'Left Align Text', command: 'justifyLeft', state: true },
  center: { icon: 'utility:center_align_text', label: 'Center Align Text', command: 'justifyCenter', state: true },
  right: { icon: 'utility:right_align_text', label: 'Right Align Text', command: 'justifyRight', state: true },
  clear: { icon: 'utility:remove_formatting', label: 'Remove Formatting', command: 'removeFormat' },
};
const GROUPS: readonly (readonly RichTextTool[])[] = [['format', 'font', 'size'], ['bold', 'italic', 'underline', 'strikethrough', 'color'], ['bulletedList', 'numberedList', 'indent', 'outdent'], ['left', 'center', 'right'], ['link', 'image'], ['clear']];
const DEFAULT_TOOLS: readonly RichTextTool[] = ['bold', 'italic', 'underline', 'strikethrough', 'bulletedList', 'numberedList', 'indent', 'outdent', 'left', 'center', 'right', 'link', 'image', 'clear'];
const FORMATS = [['Normal', 'p'], ...[1, 2, 3, 4, 5, 6].map((n) => [`Heading ${n}`, `h${n}`] as const)] as const;
const FONTS = ['System font', 'Arial', 'Courier', 'Garamond', 'Tahoma', 'Times New Roman', 'Verdana'];
const SIZES = [['8px', '1'], ['10px', '2'], ['12px', '3'], ['14px', '4'], ['18px', '5'], ['24px', '6'], ['36px', '7']] as const;

/** What saved text may hold besides web and mail links and pictures of this site. */
export interface CleanOptions {
  /** Links that dial. Only for texts the server makes, which leave out numbers that may not be called. */
  readonly calls?: boolean;
  /** Pictures of other sites tell that site who reads the text and when. For texts whose writer chose the picture. */
  readonly pictures?: 'own' | 'any';
}
let options: CleanOptions = {};
// Browsers drop these inside an address, so they must not hide what it is.
const bare = (address: string): string => address.replace(/[\u0000-\u0020]/g, '');
const mayLink = (address: string): boolean => /^(https?:\/\/|mailto:|\/(?![/\\])|#)/i.test(address) || (options.calls === true && /^tel:/i.test(address));
const mayShow = (address: string): boolean => /^(blob:|data:image\/|\/(?![/\\]))/i.test(address) || (options.pictures === 'any' && /^https:\/\//i.test(address));

let purifier: ReturnType<typeof DOMPurify> | null = null;
function purify(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  // An own copy: a hook on the shared one would change every other place that uses it.
  purifier = DOMPurify(window);
  // The site's security policy ignores style="..." in saved text, so alignment is kept as the old align attribute.
  purifier.addHook('beforeSanitizeAttributes', (el) => {
    const align = /text-align:\s*(left|center|right|justify)/.exec(el.getAttribute?.('style') ?? '')?.[1];
    if (align) el.setAttribute('align', align);
  });
  purifier.addHook('uponSanitizeAttribute', (_, data) => {
    if (data.attrName === 'href') data.keepAttr = mayLink(bare(data.attrValue));
    if (data.attrName === 'src') data.keepAttr = mayShow(bare(data.attrValue));
  });
  return purifier;
}

/** Only the tags the toolbar can make, and safe links and pictures. Run on everything that comes in and goes out. */
export function cleanHtml(html: string, allow: CleanOptions = {}): string {
  options = allow;
  return purify().sanitize(html, {
    ALLOWED_TAGS: ['p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'ul', 'ol', 'li', 'a', 'img', 'span', 'font', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'hr', 'code', 'pre', 'sub', 'sup'],
    ALLOWED_ATTR: ['href', 'target', 'rel', 'src', 'alt', 'width', 'height', 'color', 'face', 'size', 'align', 'colspan', 'rowspan'],
    // Also asked about plain words such as align="center" and face="Arial": those have no colon. The hook above decides about addresses.
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  });
}

export interface RichTextEditorProps extends FieldProps {
  readonly value: string;
  readonly onChange: (html: string) => void;
  readonly tools?: readonly RichTextTool[];
  readonly placeholder?: string;
  /** Asks for a web address or a picture; without it the tool is left out. */
  readonly onAskLink?: (current: string) => Promise<string | null>;
  readonly onAskImage?: () => Promise<{ readonly src: string; readonly alt: string } | null>;
  /** Whose pictures stay in the text. Without it: any site's where a picture can be asked for, else only this site's. */
  readonly pictures?: CleanOptions['pictures'];
  readonly minHeight?: number;
  readonly onBlur?: () => void;
}

/** A text box with a formatting toolbar. The value is HTML. Ctrl+B, Ctrl+I and Ctrl+U work as everywhere. */
export function RichTextEditor({ value, onChange, tools = DEFAULT_TOOLS, placeholder, onAskLink, onAskImage, pictures = onAskImage ? 'any' : 'own', minHeight = 120, onBlur, ...p }: RichTextEditorProps) {
  const ids = useField(p);
  const area = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const saved = useRef<Range | null>(null);
  const sent = useRef<string | null>(null);
  const clean = (html: string): string => cleanHtml(html, { pictures });
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const [format, setFormat] = useState('p');
  useEffect(() => {
    // Our own change comes back as `value`; writing it again would move the caret to the start.
    if (area.current && value !== sent.current) { area.current.innerHTML = clean(value); sent.current = value; }
  }, [value]);
  const report = (): void => {
    if (!area.current) return;
    const text = area.current.textContent?.trim() || area.current.querySelector('img') ? clean(area.current.innerHTML) : '';
    if (text !== sent.current) { sent.current = text; onChange(text); }
  };
  const look = (): void => {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !area.current?.contains(sel.anchorNode)) return;
    saved.current = sel.getRangeAt(0).cloneRange();
    setOn(new Set(Object.values(TOOLS).filter((t) => t.state && document.queryCommandState(t.command)).map((t) => t.command)));
    const block = document.queryCommandValue('formatBlock').toLowerCase();
    setFormat(/^h[1-6]$/.test(block) ? block : 'p');
  };
  useEffect(() => {
    document.addEventListener('selectionchange', look);
    return () => document.removeEventListener('selectionchange', look);
  }, []);
  // execCommand is old but works in every browser and keeps Undo; nothing has replaced it for simple editors.
  const run = (command: string, arg?: string): void => {
    area.current?.focus();
    if (saved.current) { const sel = document.getSelection(); sel?.removeAllRanges(); sel?.addRange(saved.current); }
    document.execCommand(command, false, arg);
    look();
    report();
  };
  const usable = tools.filter((t) => (t !== 'link' || onAskLink) && (t !== 'image' || onAskImage));
  const onBarKey = (e: KeyboardEvent): void => {
    if (!(e.target instanceof HTMLButtonElement)) return;
    const all = [...(bar.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select') ?? [])];
    const next = moveAcross(e.key, all.indexOf(e.target), all.length);
    if (next !== null) { e.preventDefault(); all[next]!.focus(); }
  };
  const tool = (t: RichTextTool) => {
    const simple = TOOLS[t];
    if (simple) return <li key={t}><ButtonIcon icon={simple.icon} label={simple.label} variant="border-filled" selected={simple.state ? on.has(simple.command) : undefined} disabled={p.disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => run(simple.command)} /></li>;
    if (t === 'link') return <li key={t}><ButtonIcon icon="utility:link" label="Link" variant="border-filled" disabled={p.disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => { const text = document.getSelection()?.toString() ?? ''; void onAskLink!(text).then((href) => { if (href) run(text ? 'createLink' : 'insertHTML', text ? href : cleanHtml(`<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`)); }); }} /></li>;
    if (t === 'image') return <li key={t}><ButtonIcon icon="utility:image" label="Image" variant="border-filled" disabled={p.disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => { void onAskImage!().then((img) => { if (img) run('insertHTML', clean(`<img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt)}">`)); }); }} /></li>;
    if (t === 'color') return <li key={t}><label className="sf-text-color" title="Text Color"><span className="slds-assistive-text">Text Color</span><input type="color" defaultValue="#181818" disabled={p.disabled} onChange={(e) => run('foreColor', e.target.value)} /></label></li>;
    if (t === 'format') return <li key={t}><select className="slds-select sf-tool-select" aria-label="Paragraph Format" disabled={p.disabled} value={format} onChange={(e) => run('formatBlock', `<${e.target.value}>`)}>{FORMATS.map(([name, tag]) => <option key={tag} value={tag}>{name}</option>)}</select></li>;
    const list = t === 'font' ? FONTS.map((f) => [f, f === 'System font' ? 'system-ui' : f] as const) : SIZES;
    return (
      <li key={t}><select className="slds-select sf-tool-select" aria-label={t === 'font' ? 'Font' : 'Size'} disabled={p.disabled} defaultValue={list[t === 'font' ? 0 : 2]![1]} onChange={(e) => run(t === 'font' ? 'fontName' : 'fontSize', e.target.value)}>
        {list.map(([name, arg]) => <option key={name} value={arg}>{name}</option>)}
      </select></li>
    );
  };
  return (
    <FormElement {...p} ids={ids}>
      <div className={cx('slds-rich-text-editor slds-grid slds-grid_vertical slds-nowrap', p.error && 'slds-has-error')}>
        <div ref={bar} role="toolbar" aria-label={`${p.label}: formatting`} className="slds-rich-text-editor__toolbar slds-shrink-none" onKeyDown={onBarKey}>
          {GROUPS.map((g) => g.filter((t) => usable.includes(t))).filter((g) => g.length).map((g) => <ul key={g[0]} className="slds-button-group-list">{g.map(tool)}</ul>)}
        </div>
        <div className="slds-rich-text-editor__textarea slds-grid">
          <div
            ref={area} id={ids.id} role="textbox" aria-multiline="true" aria-labelledby={`${ids.id}-label`} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} contentEditable={!p.disabled} suppressContentEditableWarning
            className="slds-rich-text-area__content slds-grow sf-rich-area" data-placeholder={value ? undefined : placeholder} style={{ minHeight }} onInput={report} onBlur={() => { report(); onBlur?.(); }}
          />
        </div>
      </div>
    </FormElement>
  );
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Shows saved rich text, cleaned. */
export function RichText({ html, className, ...allow }: { readonly html: string; readonly className?: string } & CleanOptions) {
  return <div className={cx('slds-rich-text-editor__output', className)} dangerouslySetInnerHTML={{ __html: cleanHtml(html, allow) }} />;
}
