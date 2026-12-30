import { useMemo, useState } from 'react';
import type { TurnsView } from '../../../../packages/platform/src/team-api.js';
import { useUnsaved } from '../../lib/unsaved';
import { Avatar, Badge, Button, ButtonIcon, Card, CheckboxToggle, Combobox, Icon, Illustration, InlineAlert, moveItem, SortableList, useToast } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting } from './parts';

const LEAD = 'Lead';

/** Who gets the next lead: an order of people, for "Give out in turn" in the list of leads, and for new leads by themselves. */
export function Turns({ team }: SettingsPageProps) {
  const toast = useToast();
  const names = useAsk(team.names);
  const turns = useAsk(() => team.turns(LEAD));
  const { busy, error, save } = useSaving();
  const [draft, setDraft] = useState<Pick<TurnsView, 'people' | 'newOnes'> | null>(null);
  const saved = turns.data;
  const now = draft ?? saved;
  const byId = useMemo(() => new Map(names.data?.map((n) => [n.id, n])), [names.data]);
  const dirty = draft !== null && saved !== null && (draft.newOnes !== saved.newOnes || draft.people.join() !== saved.people.join());
  useUnsaved(dirty);
  if (!now || !names.data) return <Waiting of={turns.data ? names : turns} />;
  const change = (part: Partial<Pick<TurnsView, 'people' | 'newOnes'>>): void => setDraft({ people: now.people, newOnes: now.newOnes, ...part });
  const nameFor = (id: string): string => byId.get(id)?.name ?? 'Somebody who is gone';
  const free = names.data.filter((n) => n.active && !now.people.includes(n.id)).map((n) => ({ value: n.id, label: n.name }));
  const next = saved?.next != null && now.people.includes(saved.next) ? saved.next : now.people[0];
  const send = async (): Promise<void> => {
    const answer = await save(() => team.saveTurns(LEAD, { people: now.people, newOnes: now.people.length > 0 && now.newOnes }));
    if (!answer) return;
    turns.set(answer.done);
    setDraft(null);
    toast({ variant: 'success', title: 'Saved.' });
  };
  return (
    <div className="st-cards">
      <InlineAlert variant="info">Leads are given out one after the other, to each person in this order, and then from the top again. In a list of leads, tick the rows and press "Give Out in Turn".</InlineAlert>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card title="Who gets leads, in this order" icon="standard:queue" actions={<><Button disabled={!dirty || busy} onClick={() => setDraft(null)}>Undo Changes</Button><Button variant="brand" disabled={!dirty || busy} onClick={() => void send()}>Save</Button></>}>
        <div className="st-form">
          {now.people.length === 0 ? <Illustration picture="none" title="Nobody is in the list yet." /> : (
            <SortableList className="st-turns" label="Who gets leads, in this order" items={now.people} itemId={(id) => id} itemLabel={nameFor} onReorder={(people) => change({ people })} render={(id, drag, i) => (
              <li {...drag.itemProps} className="st-turn">
                <span {...drag.handleProps} className="st-turn-handle" data-dnd-handle><Icon name="utility:drag" size="x-small" /></span>
                <span className="st-turn-number">{i + 1}</span>
                <Avatar name={nameFor(id)} size="small" />
                <span className="st-turn-name">{nameFor(id)} {byId.get(id)?.active === false ? <Badge>Switched off: left out</Badge> : id === next ? <Badge tone="success">Next</Badge> : null}</span>
                <ButtonIcon icon="utility:up" label={`Move ${nameFor(id)} up`} disabled={i === 0} onClick={() => change({ people: moveItem(now.people, i, i - 1) })} />
                <ButtonIcon icon="utility:down" label={`Move ${nameFor(id)} down`} disabled={i === now.people.length - 1} onClick={() => change({ people: moveItem(now.people, i, i + 2) })} />
                <ButtonIcon icon="utility:close" label={`Take ${nameFor(id)} out`} onClick={() => change({ people: now.people.filter((p) => p !== id) })} />
              </li>
            )} />
          )}
          <Combobox label="Add a person" searchable options={free} value={null} placeholder={free.length ? 'Search people...' : 'Everybody is in the list'} disabled={free.length === 0} onChange={(id) => { if (id) change({ people: [...now.people, id] }); }} />
          <CheckboxToggle label="Give out new leads by themselves" checked={now.newOnes && now.people.length > 0} disabled={now.people.length === 0} onText="On" offText="Off" onChange={(newOnes) => change({ newOnes })} />
          <p className="lb-weak">A new lead for which nobody chose an owner goes to the next person at once.</p>
        </div>
      </Card>
    </div>
  );
}
