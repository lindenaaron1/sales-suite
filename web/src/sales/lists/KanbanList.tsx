import { useEffect, useRef, useState } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { QuerySpec } from '../../../../packages/platform/src/contracts.js';
import type { PathBody } from '../../../../packages/platform/src/page-engine/index.js';
import { shortMoney } from '../../lib/money';
import { ButtonIcon, Illustration, InlineAlert, KanbanBoard, RichText, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { fieldNamed, useChanges, useCrm, useLoad, useTellChanges } from '../api/context';
import { FieldValue, PathValue } from '../fields/FieldValue';
import { wordsAt } from '../fields/words';
import { useLinks } from '../nav/context';
import { saveUnlessChanged } from '../record/unless-changed';
import { celebrates, throwConfetti } from '../ui/confetti';
import { Answer, CardStencil } from '../ui/Stencil';
import { specOf, type ListBody, type Visit } from './body';
import { groupsOf, withTotals, type KanbanSettings } from './groups';
import { hasOwner } from '../record/give';
import { useRowActions } from './row-actions';

export interface KanbanListProps {
  readonly describe: DescribeView;
  readonly body: ListBody;
  readonly visit: Visit;
  /** The records of a Recently Viewed list, which no filter describes; null for every other list. */
  readonly only: readonly string[] | null;
  readonly settings: KanbanSettings;
  /** Null while the panel with the guidance is closed. */
  readonly onDetailsClose: (() => void) | null;
}

/** The most cards on a board. */
const MOST_CARDS = 200;
const LINES = 4;

/** The list as cards in columns; dragging one to another column changes its field. */
export function KanbanList({ describe, body, visit, only, settings, onDetailsClose }: KanbanListProps) {
  const crm = useCrm();
  const links = useLinks();
  const toast = useToast();
  const tell = useTellChanges();
  const menu = useRowActions(hasOwner(describe));
  const [picked, setPicked] = useState<string | null>(null);
  const { groupBy, summarizeBy } = settings;
  const group = fieldNamed(describe, groupBy);
  const [title = describe.nameField, ...lines] = (body.columns ?? []).slice(0, LINES);
  const usual = specOf(describe.name, body, visit, [describe.nameField, title, groupBy, ...lines, ...(summarizeBy ? [summarizeBy] : []), 'LastModifiedDate'], only ? [{ field: 'Id', operator: 'in', value: only }] : []);
  // The largest amount comes first where the list has no order of its own.
  const spec: QuerySpec = { ...usual, sort: usual.sort?.length || !summarizeBy ? usual.sort : [{ field: summarizeBy, direction: 'desc' }], limit: MOST_CARDS };
  const cards = useLoad(JSON.stringify(spec), () => crm.query(spec));
  const latest = useRef(cards.data);
  latest.current = cards.data;
  const cut = (cards.data?.total ?? 0) > MOST_CARDS;
  // The columns count every record of the list, not only the cards that are shown.
  const { fields: _, limit: __, withTotal: ___, sort: ____, ...all } = spec;
  const wholeSpec = cut ? { ...all, groupBy, ...(summarizeBy && { sumOf: summarizeBy }) } : null;
  const whole = useLoad(wholeSpec && JSON.stringify(wholeSpec), () => crm.groups(wholeSpec!));
  const design = useLoad(`path ${describe.name}`, async () => (await crm.layout(describe.name)).path).data?.body as unknown as PathBody | undefined;
  const path = design?.picklistField === groupBy ? design : null;
  const step = path?.pathAssistantSteps.find((s) => s.picklistValueName === cards.data?.records.find((r) => r.id === picked)?.values[groupBy]);
  useChanges([{ object: describe.name, id: '*' }], () => { cards.reload(); whole.reload(); });
  useEffect(() => {
    if (cut) toast({ variant: 'info', title: `This view shows the first ${MOST_CARDS} ${describe.labelPlural}.`, message: 'To see them all, switch to the grid view.' });
  }, [cut, describe.labelPlural, toast]);
  if (!group) return <InlineAlert>Choose what to group the cards by in Kanban Settings.</InlineAlert>;

  const move = async (id: string, to: string): Promise<void> => {
    const before = latest.current;
    const card = before?.records.find((r) => r.id === id);
    if (!before || !card) return;
    const words = group.picklist?.find((p) => p.value === to)?.label ?? before.records.find((r) => r.values[groupBy] === to)?.display[groupBy] ?? to;
    cards.set({ ...before, records: before.records.map((r) => (r.id === id ? { ...r, values: { ...r.values, [groupBy]: to || null }, display: { ...r.display, [groupBy]: words } } : r)) });
    try {
      const values = { [groupBy]: to || null };
      await saveUnlessChanged(card.values, values, (lastModified) => crm.update(describe.name, id, { values, ...(lastModified && { lastModified }) }), (fields) => crm.record(describe.name, id, fields));
      if (celebrates(path, to)) throwConfetti();
      tell([{ object: describe.name, id }]);
    } catch (error) {
      // Only this card goes back: another one may have been moved and saved meanwhile.
      if (latest.current) cards.set({ ...latest.current, records: latest.current.records.map((r) => (r.id === id ? card : r)) });
      cards.reload();
      toast({ variant: 'error', title: `We couldn't move the card.`, message: messageOf(error) });
    }
  };
  const isLost = (value: string): boolean => describe.name === 'Opportunity' && group.picklist?.some((p) => p.value === value && p.closed && !p.won) === true;
  const line = (r: RecordView, path: string) => { const f = fieldNamed(describe, path); return f ? <FieldValue key={path} field={f} record={r} short /> : r.display[path] && <PathValue key={path} record={r} path={path} />; };
  return (
    <div className="dl-kanban">
      <div className="dl-kanban-board">
        <Answer of={cards} wait={<CardStencil rows={6} columns={4} />}>{({ records }) => (
          <KanbanBoard canMove={group.updateable} selected={picked} onSelect={setPicked} onMove={(id, to) => void move(id, to)}
            // The column for lost opportunities comes only when the list holds any.
            columns={withTotals(groupsOf(records, group), cut ? whole.data : null, group, summarizeBy).filter((g) => g.count > 0 || !isLost(g.key)).map((g) => ({
              id: g.key, label: g.label, count: g.count, ...(summarizeBy && g.count > 0 && { summary: shortMoney(g.sum) }),
              cards: g.records.map((r) => ({ id: r.id, title: wordsAt(r, title) || r.display[describe.nameField] || '(no name)', href: links.record(r.object, r.id), actions: menu(r), lines: lines.filter((p) => r.display[p]).map((p) => line(r, p)) })),
            }))} />
        )}</Answer>
      </div>
      {onDetailsClose && (
        <aside className="dl-side-panel" aria-label="Details">
          <div className="dl-side-head"><h2>Details</h2><ButtonIcon icon="utility:close" label="Close details" onClick={onDetailsClose} /></div>
          <div className="dl-side-body">{step?.info ? <><h3 className="slds-text-title_bold">Guidance for Success</h3><RichText html={step.info} /></> : <Illustration>{picked ? 'No guidance has been set up for this step.' : 'Select a card to see the fields and tips for its step.'}</Illustration>}</div>
        </aside>
      )}
    </div>
  );
}
