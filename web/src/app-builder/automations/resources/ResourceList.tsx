import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cx, Icon, Spinner } from '../../../ui';
import type { FieldDef } from '../../engine';
import { useEditor } from '../editor/context';
import { fieldType, type ValueType } from '../flow';
import type { FlowScope, OfferTo, Pick } from '../model/scope';
import { typeIcon, typeWords } from '../model/scope';

/** Which of the resources a box takes. `true` for everything. */
export type Accepts = (type: ValueType, path: string) => boolean;

interface Row {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly group: string;
  readonly icon: Pick['icon'];
  readonly path: string | null;
  readonly into: { readonly path: string; readonly object: string | null; readonly label: string } | null;
}

/** Lookups go this deep. */
const DEEPEST = 5;

const fieldTypeOf = (f: FieldDef): ValueType => ({ type: fieldType(f), collection: false });

function rowsOf(scope: FlowScope, at: Row['into'], depth: number, to: OfferTo): readonly Row[] | null {
  const { accepts, writable } = to;
  if (at === null) {
    return scope.picks.flatMap((p): Row[] => {
      const offer = scope.offer(p, to);
      return offer ? [{ id: p.path, label: p.label, note: p.note, group: p.group, icon: p.icon, path: offer.whole ? p.path : null, into: offer.opens ? { path: p.path, object: p.inside === 'fields' ? p.type.object! : null, label: p.label } : null }] : [];
    });
  }
  if (at.object === null) return outputRows(scope, at.path, accepts);
  const object = scope.catalog.find(at.object);
  if (!object) return null;
  return object.fields.flatMap((f): Row[] => {
    const path = `${at.path}.${f.name}`;
    const own = (!writable || f.updateable || f.createable) && accepts(fieldTypeOf(f), path) ? [{ id: path, label: f.label, note: f.name, group: 'Fields', icon: typeIcon(fieldTypeOf(f)), path, into: null }] : [];
    const target = f.referenceTo?.[0];
    const related = f.relationshipName && target && !writable && depth < DEEPEST ? [{ id: `${path} >`, label: `${f.label} >`, note: scope.objectLabel(target), group: 'Related Records', icon: 'utility:linked' as const, path: null, into: { path: `${at.path}.${f.relationshipName}`, object: target, label: f.label } }] : [];
    return [...own, ...related];
  }).sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}

function outputRows(scope: FlowScope, name: string, accepts: Accepts): readonly Row[] {
  return scope.outputsOf(name).flatMap((o): Row[] => {
    const path = `${name}.${o.name}`;
    const into = o.type.type === 'record' && !o.type.collection && o.type.object ? { path, object: o.type.object, label: o.label } : null;
    const whole = accepts(o.type, path);
    return whole || into ? [{ id: o.name, label: o.label, note: typeWords(o.type), group: 'Outputs', icon: typeIcon(o.type), path: whole ? path : null, into }] : [];
  });
}

export interface ResourceListProps extends OfferTo {
  readonly find: string;
  readonly onChoose: (path: string) => void;
  /** Rows above the resources: the values of a picklist, True and False. */
  readonly fixed?: readonly { readonly value: string; readonly label: string }[];
  readonly onFixed?: (value: string) => void;
  readonly onNew?: () => void;
  /** The box above the list, whose arrow keys move through it. */
  readonly keys?: { current: ((e: KeyboardEvent) => boolean) | null };
  /** The box takes no words of its own, so Enter takes the one match that is left. */
  readonly only?: boolean;
}

/** The open list under a value box: resources by kind, and the fields inside records one step at a time. */
export function ResourceList({ find, accepts, writable, elements, onChoose, fixed = [], onFixed, onNew, keys, only = false }: ResourceListProps) {
  const { scope, want } = useEditor();
  const [trail, setTrail] = useState<readonly NonNullable<Row['into']>[]>([]);
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLUListElement | null>(null);
  /** What was typed to find the record; only what is typed after it searches the record's fields. */
  const [passed, setPassed] = useState('');
  const at = trail.at(-1) ?? null;
  useEffect(() => { if (at?.object) want(at.object); }, [at, want]);
  useEffect(() => { setActive(-1); }, [find, trail]);
  const enter = (into: NonNullable<Row['into']>): void => { setTrail([...trail, into]); setPassed(find); };

  const words = (at && find.startsWith(passed) ? find.slice(passed.length) : find).trim().toLowerCase();
  const all = rowsOf(scope, at, trail.length, { accepts, writable, elements });
  const rows = (all ?? []).filter((r) => !words || r.label.toLowerCase().includes(words) || r.note.toLowerCase().includes(words) || (r.path?.toLowerCase().includes(words) ?? false));
  const values = at === null ? fixed.filter((f) => !words || f.label.toLowerCase().includes(words)) : [];
  const entries: readonly { readonly id: string; readonly run: () => void }[] = [
    ...(at === null && onNew ? [{ id: ' new', run: onNew }] : []), ...(at === null ? [] : [{ id: ' back', run: () => setTrail(trail.slice(0, -1)) }]),
    ...values.map((v) => ({ id: ` value ${v.value}`, run: () => onFixed?.(v.value) })),
    ...rows.map((r) => ({ id: r.id, run: () => { if (r.path !== null) onChoose(r.path); else if (r.into) enter(r.into); } })),
  ];
  const step = (id: string, forward: boolean): boolean => {
    const into = rows.find((r) => r.id === id)?.into;
    if (forward && into) { enter(into); return true; }
    if (!forward && at) { setTrail(trail.slice(0, -1)); return true; }
    return false;
  };
  if (keys) {
    keys.current = (e) => {
      const now = entries[active] ?? (only && words !== '' && values.length + rows.length === 1 ? entries.at(-1) : undefined);
      if (e.key === 'ArrowDown') setActive(active + 1 < entries.length ? active + 1 : 0);
      else if (e.key === 'ArrowUp') setActive(active > 0 ? active - 1 : entries.length - 1);
      else if (e.key === 'Enter' && now) now.run();
      else if (e.key === 'ArrowRight' && now && words === '') return step(now.id, true);
      else if (e.key === 'ArrowLeft' && words === '') return step(now?.id ?? '', false);
      else return false;
      return true;
    };
  }
  useEffect(() => { list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const item = (id: string, content: React.ReactNode, more?: React.ReactNode) => {
    const i = entries.findIndex((e) => e.id === id);
    return (
      <li key={id} role="option" aria-selected={i === active} data-on={i === active} className={cx('fb-pick', i === active && 'fb-pick_on')}>
        <button type="button" tabIndex={-1} className="fb-pick-main" onClick={entries[i]!.run}>{content}</button>{more}
      </li>
    );
  };
  let group = '';
  return (
    <ul ref={list} role="listbox" aria-label="Resources" className="fb-picks" onMouseDown={(e) => e.preventDefault()}>
      {at === null && onNew ? item(' new', <><Icon name="utility:add" size="xx-small" /><span>New Resource</span></>) : null}
      {at ? item(' back', <><Icon name="utility:chevronleft" size="xx-small" /><strong>{trail.map((t) => t.label).join(' > ')}</strong></>) : null}
      {values.length ? <li role="presentation" className="fb-pick-group">Values</li> : null}
      {values.map((v) => item(` value ${v.value}`, <span>{v.label}</span>))}
      {rows.map((r) => {
        const head = r.group !== group ? <li key={`g ${r.group}`} role="presentation" className="fb-pick-group">{r.group}</li> : null;
        group = r.group;
        const step_ = r.into && r.path !== null ? <button type="button" tabIndex={-1} className="fb-pick-into" title={`Fields of ${r.label}`} onClick={() => enter(r.into!)}><Icon name="utility:chevronright" size="xx-small" /><span className="slds-assistive-text">Fields of {r.label}</span></button> : null;
        return [head, item(r.id, <><Icon name={r.icon} size="x-small" /><span className="fb-pick-text"><span>{r.label}</span><small>{r.note}</small></span>{r.into && r.path === null ? <Icon name="utility:chevronright" size="xx-small" /> : null}</>, step_)];
      })}
      {all === null ? <li role="presentation" className="fb-pick-wait"><Spinner size="small" /></li> : rows.length + values.length === 0 ? <li role="presentation" className="fb-pick-none">No matching resources.</li> : null}
    </ul>
  );
}
