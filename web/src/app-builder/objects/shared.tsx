import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useDesignChanges } from '../../lib/design-changes';
import { Button, Card, Icon, Illustration, InlineAlert, Spinner, VerticalNavigation, iconOr } from '../../ui';
import { isDeletedHere, type OpenDesign } from '../api/client';
import { LockedNotice, useRequest } from '../designs/windows';
import { labelOf } from '../../sales/fields/kinds';
import type { DescribeView, Design, DesignRef, DesignSave, FieldDef, JsonObject, ObjectDef } from '../engine';
import { USUAL_DUPLICATE_RULES } from '../engine';
import { useApi, useFormApi, useLoad, useSession, type Loaded } from '../frame/context';
import { isAmong, OWN_SAVE_MS } from '../frame/changed-elsewhere';
import { Frame } from '../frame/Frame';
import { forgetUnsaved, hasUnsaved, useGo } from '../frame/leave';
import { pathTo } from '../frame/routes';
import './objects.css';

/** The pages of one object, as the menu at the left lists them. */
export const OBJECT_PAGES = [
  { id: 'details', label: 'Details' }, { id: 'fields', label: 'Fields & Relationships' }, { id: 'page-layouts', label: 'Page Layouts' }, { id: 'record-pages', label: 'Record Pages' },
  { id: 'actions', label: 'Buttons, Links, and Actions' }, { id: 'compact-layouts', label: 'Compact Layouts' }, { id: 'limits', label: 'Object Limits' }, { id: 'search-layouts', label: 'Search Layouts' },
  { id: 'list-view-buttons', label: 'List View Button Layout' }, { id: 'validation-rules', label: 'Validation Rules' }, { id: 'path', label: 'Path Settings' },
  { id: 'flow-triggers', label: 'Object Automations' }, { id: 'lead-conversion', label: 'Lead Conversion' }, { id: 'duplicate-rules', label: 'Duplicate Rules' }, { id: 'list-settings', label: 'List View Settings' },
] as const;
/** The pages that only some objects have. */
const ONLY_ON: Readonly<Record<string, readonly string[]>> = { 'lead-conversion': ['Lead'], 'duplicate-rules': Object.keys(USUAL_DUPLICATE_RULES) };
export const pagesOf = (object: string): readonly (typeof OBJECT_PAGES)[number][] => OBJECT_PAGES.filter((p) => ONLY_ON[p.id]?.includes(object) ?? true);
export type ObjectPage = (typeof OBJECT_PAGES)[number]['id'];

export const isPlain = (e: MouseEvent): boolean => !(e.ctrlKey || e.metaKey || e.shiftKey);

/** A link inside the Builder: it asks before unsaved changes are lost, and Ctrl opens it in a new tab. */
export function Go({ to, children }: { readonly to: string; readonly children: ReactNode }) {
  const go = useGo();
  return <a href={to} onClick={(e) => { if (isPlain(e)) { e.preventDefault(); go(to); } }}>{children}</a>;
}

/** After a save: the editor's changes are kept, so nothing needs to be asked. */
export function useGoSaved(): (path: string) => void {
  const go = useGo();
  return useCallback((path) => { forgetUnsaved(); go(path); }, [go]);
}

export function useObjectLabels(): (name: string) => string {
  const { objects } = useSession();
  return useCallback((name) => objects.find((o) => o.name === name)?.label ?? name, [objects]);
}

interface ObjectFrameProps {
  readonly object: ObjectDef;
  readonly page: ObjectPage;
  readonly children: ReactNode;
}
/** One object: its name on top, the menu at the left, the page beside it. */
export function ObjectFrame({ object, page, children }: ObjectFrameProps) {
  const go = useGo();
  return (
    <Frame section="objects">
      <header className="ob-head">
        <Icon name={iconOr(object.icon, 'standard:entity')} size="medium" />
        <div><p className="ob-over"><Go to={pathTo('objects')}>Objects and Fields</Go></p><h1>{object.label}</h1></div>
      </header>
      <div className="ob-object">
        <Card flush className="ob-menu">
          <VerticalNavigation label={`${object.label} pages`} current={page} onSelect={(id) => go(pathTo('objects', object.name, id))}
            sections={[{ id: 'pages', items: pagesOf(object.name).map(({ id, label }) => ({ id, label, href: pathTo('objects', object.name, id) })) }]} />
        </Card>
        <div className="ob-page">{children}</div>
      </div>
    </Frame>
  );
}

export function useOpenDesign<B = JsonObject>(ref: DesignRef | null): Loaded<OpenDesign<B>> {
  const api = useApi();
  const loaded = useLoad(ref && `design ${ref.kind} ${ref.name}`, () => api.design<B>(ref!));
  // What the person is typing stays. A save over a newer version is refused, with words that say so.
  const { reload } = loaded;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), [reload]);
  // A deletion made on this very page is told too, a moment before the page is left: then there is nothing to read any more.
  useDesignChanges((changes) => {
    if (!isAmong(changes, ref)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (!hasUnsaved() && !(ref && isDeletedHere(ref))) reload(); }, OWN_SAVE_MS);
  });
  return loaded;
}

interface OpenedProps<T> {
  readonly of: Pick<Loaded<T>, 'data' | 'error' | 'reload'>;
  readonly children: (data: T) => ReactNode;
}
/** Draws a design, or what else a page needs, once it is there, and says why when it can't be opened. */
export function Opened<T>({ of, children }: OpenedProps<T>) {
  if (of.data) return <>{children(of.data)}</>;
  if (of.error) return <Card><Illustration picture="none" title="This could not be opened." action={<Button onClick={of.reload}>Try again</Button>}>{of.error}</Illustration></Card>;
  return <Card><div className="lb-wait"><Spinner /></div></Card>;
}

/** Without a summary the server writes one from what changed. */
export type SaveRequest = Omit<DesignSave, 'summary'> & { readonly summary?: string; readonly confirmDataLoss?: boolean };
/** Saves a design, new or not, and keeps what went wrong. */
export function useSaveDesign(): { readonly busy: boolean; readonly error: string | null; readonly clear: () => void; readonly save: (request: SaveRequest, then: (design: Design) => void) => void } {
  const api = useFormApi();
  const { busy, error, clear, run } = useRequest();
  return {
    busy, error, clear,
    save: (asked, then) => void run(async () => {
      const request = { summary: '', ...asked };
      const { design } = await (request.baseVersion === null ? api.create(request) : api.save(request));
      then(design);
    }),
  };
}

/** Everything the server found wrong, one line each. */
export function SaveError({ error }: { readonly error: string | null }) {
  const box = useRef<HTMLDivElement | null>(null);
  // The Save that was pressed may stand far below.
  useEffect(() => { if (error) box.current?.scrollIntoView?.({ block: 'center' }); }, [error]);
  if (!error) return null;
  const lines = error.split('\n').filter(Boolean);
  return (
    <div ref={box} className="ob-error"><InlineAlert variant="error">{lines.length > 1 ? <><strong>Review the errors on this page.</strong><ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul></> : lines[0]}</InlineAlert></div>
  );
}

interface SetupCardProps {
  readonly title: string;
  /** Small above the title. */
  readonly over?: string;
  readonly back?: { readonly label: string; readonly to: string };
  readonly actions?: ReactNode;
  readonly design?: Pick<Design, 'label' | 'locked' | 'lockReason'> | null;
  readonly error?: string | null;
  readonly children: ReactNode;
}
/** One page: "« Back to Lead Compact Layouts", a title with its buttons, and what is on it. */
export function SetupCard({ title, over, back, actions, design, error = null, children }: SetupCardProps) {
  return (
    <Card className="ob-card">
      {back ? <p className="ob-back"><Go to={back.to}>« Back to {back.label}</Go></p> : null}
      <div className="ob-card-head"><div>{over ? <p className="ob-over">{over}</p> : null}<h2>{title}</h2></div><div className="ob-buttons">{actions}</div></div>
      {design?.locked ? <LockedNotice design={design} /> : null}
      <SaveError error={error} />
      {children}
    </Card>
  );
}

/** A list of labels and values in two columns, as on every detail page. */
export function Facts({ title, rows }: { readonly title?: string; readonly rows: readonly (readonly [label: string, value: ReactNode] | null)[] }) {
  return (
    <section className="ob-facts-part">
      {title ? <h3 className="ob-bar">{title}</h3> : null}
      <dl className="ob-facts">{rows.filter((r) => r !== null).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === '' || value === null || value === undefined ? <span className="lb-weak">None</span> : value}</dd></div>)}</dl>
    </section>
  );
}

export const Tick = ({ on, label }: { readonly on: boolean; readonly label: string }) => <span className="ob-tick">{on ? <Icon name="utility:check" size="xx-small" title={`${label}: yes`} /> : <span className="slds-assistive-text">{label}: no</span>}</span>;

/** Fields as the rows of a picker, by label. Two fields with the same label also show their names. */
export function fieldOptions(fields: readonly FieldDef[]): readonly { readonly value: string; readonly label: string }[] {
  const count = new Map<string, number>();
  for (const f of fields) count.set(f.label, (count.get(f.label) ?? 0) + 1);
  return fields.map((f) => ({ value: f.name, label: count.get(f.label)! > 1 ? `${f.label} (${f.name})` : f.label })).sort((a, b) => a.label.localeCompare(b.label));
}

/** The same, and what a list holds already that is no field of the object itself, such as "Owner.Name". */
export function columnOptions(fields: readonly FieldDef[], held: readonly string[], describe: DescribeView | null): ReturnType<typeof fieldOptions> {
  return [...fieldOptions(fields), ...held.filter((h) => !fields.some((f) => f.name === h)).map((h) => ({ value: h, label: labelOf(describe, h) }))];
}

/** A draft that starts from what was loaded, and starts again when another version is loaded. */
export function useDraftOf<T>(start: T, version: string): { readonly draft: T; readonly set: (next: T | ((now: T) => T)) => void; readonly dirty: boolean } {
  const [state, setState] = useState({ version, start, draft: start });
  const current = state.version === version ? state : { version, start, draft: start };
  useEffect(() => { if (state.version !== version) setState({ version, start, draft: start }); }, [state.version, version, start]);
  const set = useCallback((next: T | ((now: T) => T)) => setState((s) => ({ ...s, draft: typeof next === 'function' ? (next as (now: T) => T)(s.draft) : next })), []);
  return { draft: current.draft, set, dirty: JSON.stringify(current.draft) !== JSON.stringify(current.start) };
}
