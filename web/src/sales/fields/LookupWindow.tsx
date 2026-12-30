import { useId, useRef, useState } from 'react';
import type { LookupRequest, SearchView } from '../../../../packages/platform/src/api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { Button, Combobox, cx, InlineAlert, Modal, SearchInput } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useCrm, useDescribe, useLoad, useSession } from '../api/context';
import { Failed, Stencil } from '../ui/Stencil';
import { labelOf } from './kinds';
import { wordsAt } from './words';

type Group = SearchView['groups'][number];

export interface LookupWindowProps {
  readonly object: string;
  readonly field: Pick<FieldDef, 'name' | 'referenceTo' | 'lookupFilter'>;
  readonly request: LookupRequest;
  /** What was typed in the box. */
  readonly q: string;
  /** The objects "New" is offered for. */
  readonly creatable: readonly string[];
  readonly onNew: (object: string) => void;
  readonly onChoose: (id: string, name: string) => void;
  readonly onClose: () => void;
}

/** "Show more results": every record that fits, with the columns chosen under Search Layouts. */
export function LookupWindow({ object, field, request, q, creatable, onNew, onChoose, onClose }: LookupWindowProps) {
  const crm = useCrm();
  const session = useSession();
  const targets = (field.referenceTo ?? []).filter((t) => objectNamed(session, t));
  const [target, setTarget] = useState(targets.find((t) => t === request.target) ?? targets[0] ?? '');
  const [typed, setTyped] = useState(q);
  const [asked, setAsked] = useState(q);
  const [unfiltered, setUnfiltered] = useState(false);
  const [picked, setPicked] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [asking, setMore] = useState<{ readonly question: string; readonly problem: string | null } | null>(null);
  const def = objectNamed(session, target);
  const describe = useDescribe(target || null);
  const filter = field.lookupFilter;

  const ask = async (offset: number): Promise<Group> =>
    (await crm.lookupAll(object, field.name, { ...request, q: asked, target, unfiltered, offset })).groups[0] ?? { object: target, columns: [], records: [], total: 0 };
  const question = JSON.stringify([asked, target, unfiltered]);
  const latest = useRef(question);
  latest.current = question;
  const found = useLoad(target ? question : null, () => ask(0));
  const more = async (group: Group): Promise<void> => {
    setMore({ question, problem: null });
    const next = await ask(group.records.length).catch((error: unknown) => messageOf(error));
    // By now the person may have asked for something else.
    if (latest.current !== question) return;
    if (typeof next !== 'string') found.set({ ...group, records: [...group.records, ...next.records] });
    setMore(typeof next === 'string' ? { question, problem: next } : null);
  };
  const busy = asking?.question === question && asking.problem === null;
  const problem = asking?.question === question ? asking.problem : null;
  const search = (text: string): void => { setPicked(null); setAsked(text.trim()); };
  const group = found.data;
  return (
    <Modal title="Advanced Search" size="medium" onClose={onClose} className="dl-lookup-window"
      footerStart={creatable.includes(target) ? <Button onClick={() => onNew(target)}>New {def?.label ?? target}</Button> : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!picked} onClick={() => picked && onChoose(picked.id, picked.name)}>Select</Button></>}>
      {filter?.infoMessage && <InlineAlert>{filter.infoMessage}</InlineAlert>}
      <div className="dl-lookup-find">
        {targets.length > 1 && <Combobox label="Object" hideLabel options={targets.map((t) => ({ value: t, label: objectNamed(session, t)!.labelPlural }))} value={target} onChange={(t) => { if (t) { setPicked(null); setTarget(t); } }} />}
        <SearchInput label={`Search ${def?.labelPlural ?? 'records'}`} placeholder={`Search ${def?.labelPlural ?? 'records'}...`} value={typed} onChange={setTyped} onSearch={search} autoFocus />
        <Button onClick={() => search(typed)}>Search</Button>
      </div>
      {problem && <InlineAlert variant="error">{problem}</InlineAlert>}
      {found.error ? <Failed of={found} /> : !group || !describe ? <Stencil rows={6} columns={3} /> : (
        <>
          <div className="dl-lookup-count">
            <span className="dl-none">{group.records.length < group.total ? `${group.records.length} of ${group.total}` : group.total} {group.total === 1 ? 'Result' : 'Results'}</span>
            {filter?.optional && <Button variant="base" onClick={() => { setPicked(null); setUnfiltered(!unfiltered); }}>{unfiltered ? 'Show filtered results' : 'Show all results'}</Button>}
          </div>
          {group.records.length === 0 ? <p className="dl-none">No results. Check the spelling, or use fewer words.</p> : (
            <Results group={group} label={def?.labelPlural ?? target} labelFor={(path) => labelOf(describe, path)} picked={picked?.id ?? null} onPick={(id, name) => setPicked({ id, name })} onChoose={onChoose} />
          )}
          {group.records.length < group.total && <div className="dl-cl-more"><Button disabled={busy} onClick={() => void more(group)}>Show more</Button></div>}
        </>
      )}
    </Modal>
  );
}

interface ResultsProps {
  readonly group: Group;
  readonly label: string;
  readonly labelFor: (path: string) => string;
  readonly picked: string | null;
  readonly onPick: (id: string, name: string) => void;
  readonly onChoose: (id: string, name: string) => void;
}
/** Words only: nothing here dials, writes an e-mail or leaves the form. */
function Results({ group, label, labelFor, picked, onPick, onChoose }: ResultsProps) {
  const name = useId();
  const [first = ''] = group.columns;
  return (
    <div className="dl-lookup-rows">
      <table className="slds-table slds-table_bordered slds-table_cell-buffer" aria-label={label}>
        <thead><tr className="slds-line-height_reset"><th scope="col" className="dl-lookup-tick"><span className="slds-assistive-text">Choose a row</span></th>{group.columns.map((c) => <th key={c} scope="col"><div className="slds-truncate" title={labelFor(c)}>{labelFor(c)}</div></th>)}</tr></thead>
        <tbody>
          {group.records.map((r) => {
            const words = wordsAt(r, first) || r.id;
            return (
              <tr key={r.id} className={cx('slds-hint-parent', picked === r.id && 'dl-lookup-picked')} onClick={() => onPick(r.id, words)} onDoubleClick={() => onChoose(r.id, words)}>
                <td className="dl-lookup-tick"><input type="radio" name={name} aria-label={`Select ${words}`} checked={picked === r.id} onChange={() => onPick(r.id, words)} /></td>
                {group.columns.map((c) => <td key={c}><div className="slds-truncate" title={wordsAt(r, c)}>{wordsAt(r, c)}</div></td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
