import { useEffect, useRef, useState } from 'react';
import type { LookupRequest, LookupView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { iconOr, Lookup, type FieldProps, type LookupItem } from '../../ui';
import { objectNamed, useCrm, useLoad, useObject, useSession } from '../api/context';
import { RecordWindow } from '../record/RecordWindow';
import { useStack } from '../ui/Stack';
import { isClosed } from './closed';
import { objectOfId } from './kinds';
import { LookupWindow } from './LookupWindow';
import { useLookupKind } from './use-lookup-kind';

const itemOf = (r: LookupView['results'][number]): LookupItem => ({ id: r.id, label: r.title, description: r.subtitle ?? undefined, icon: iconOr(r.icon) });

export interface RecordLookupProps extends FieldProps {
  readonly object: string;
  readonly field: Pick<FieldDef, 'name' | 'referenceTo' | 'lookupFilter'>;
  readonly value: string | null;
  readonly name: string;
  readonly recordId?: string | null;
  /** What stands in the form for the fields that the lookup's filter compares with. */
  readonly sources?: RecordValues;
  /** "+ New <Object>" at the foot of the list, where the person may make one. */
  readonly mayCreate?: boolean;
  /** A lookup that points at several objects gets a choice of object in front, and looks in one at a time. */
  readonly pickKind?: boolean;
  readonly autoFocus?: boolean;
  readonly onChange: (id: string | null, name: string) => void;
  readonly onProblem?: (problem: string | null) => void;
}
/** Finds a record by typing; the recent ones come first. */
export function RecordLookup({ object, field, value, name, recordId, sources, mayCreate = false, pickKind = false, onChange, ...base }: RecordLookupProps) {
  const crm = useCrm();
  const session = useSession();
  const onTop = useStack();
  const [asked, setAsked] = useState('');
  const targets = field.referenceTo ?? [];
  const kind = useLookupKind(pickKind, `${object}.${field.name}`, targets, value);
  const first = useObject(targets[0]);
  const target = kind?.target ?? first;
  const request: LookupRequest = { ...(recordId && { recordId }), ...(sources && { values: sources }), ...(kind && { target: kind.target.name }) };
  const key = `${object}.${field.name} ${JSON.stringify(request)}`;
  const recent = useLoad(value ? null : key, () => crm.lookup(object, field.name, request));
  const found = useLoad(asked && !value ? `${key} ${asked}` : null, () => crm.lookup(object, field.name, { ...request, q: asked }));

  // A window stays open while the form around this box draws itself again.
  const latest = useRef(onChange);
  latest.current = onChange;
  const closeTop = useRef<(() => void) | null>(null);
  useEffect(() => () => closeTop.current?.(), []);
  const choose = (id: string, words: string): void => latest.current(id, words);
  const makeNew = (of: string): void => {
    closeTop.current = onTop!((close) => <RecordWindow mode="new" object={of} id={null} options={{}} onClose={close} onSaved={(saved, words) => { close(); choose(saved.id, words); }} />);
  };
  const creatable = mayCreate && onTop ? recent.data?.creatable ?? [] : [];
  // The window has a choice of object of its own, and offers "New" for the one chosen there.
  const newHere = kind ? creatable.filter((o) => o === kind.target.name) : creatable;
  const showAll = (q: string): void => {
    closeTop.current = onTop!((close) => <LookupWindow {...{ object, field, request, q, creatable }} onNew={(of) => { close(); makeNew(of); }} onChoose={(id, words) => { close(); choose(id, words); }} onClose={close} />);
  };
  return (
    <Lookup {...base} {...kind?.choice} objectPlural={(kind || targets.length === 1) && target ? target.labelPlural : 'records'} value={value ? { id: value, label: name || value, icon: isClosed(name) ? 'utility:lock' : iconOr((objectNamed(session, objectOfId(session, value) ?? '') ?? target)?.icon) } : null}
      onChange={(item) => onChange(item?.id ?? null, item?.label ?? '')} onSearch={setAsked} results={(found.data?.results ?? []).map(itemOf)} recent={(recent.data?.results ?? []).map(itemOf)} loading={found.loading}
      newLabel={newHere.map((o) => ({ id: o, label: `New ${objectNamed(session, o)?.label ?? o}` }))} onNew={newHere.length ? (_typed, of) => makeNew(of ?? newHere[0]!) : undefined} onShowAll={onTop ? showAll : undefined} />
  );
}
