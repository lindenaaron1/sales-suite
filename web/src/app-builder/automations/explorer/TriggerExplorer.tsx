import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, Combobox, InlineAlert, ListHeader, Spinner, useToast } from '../../../ui';
import { withQuery } from '../../../sales/api/client';
import { useRequest } from '../../designs/windows';
import { useApi, useDescribe, useLoad, useSession } from '../../frame/context';
import { Frame } from '../../frame/Frame';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import type { TriggerEvent, TriggerMoment, TriggersView } from '../flow';
import { Column, EditList, FlowCard, StepCard } from './Column';
import { FlowDetails } from './FlowDetails';
import { changesOf, isShown, MOMENT_TITLES, momentsOf, numbered, ordersOf, pathsOf, pathTime, reordered, stepsOf, withOrders, type Orders, type PathRow, type Status } from './model';
import { EXPLORER, TRIGGERS } from './paths';

const EVENTS: readonly { readonly value: TriggerEvent; readonly label: string }[] = [{ value: 'Create', label: 'Created' }, { value: 'Update', label: 'Updated' }, { value: 'Delete', label: 'Deleted' }];
const STATUSES: readonly { readonly value: Status; readonly label: string }[] = [{ value: 'all', label: 'Active and Inactive' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];
const NO_PLACE = "There is no number left for this place: two locked automations stand next to each other here, or all numbers between are taken. The order wasn't changed.";

/** `/automations/trigger-explorer/Lead?event=Update`: every automation of an object, in the order they run. */
export function TriggerExplorer({ object }: { readonly object: string | undefined }) {
  const { objects } = useSession();
  const api = useApi();
  const go = useGo();
  const navigate = useNavigate();
  const toast = useToast();
  const { search } = useLocation();
  const event = EVENTS.find((e) => e.value === new URLSearchParams(search).get('event'))?.value ?? 'Create';
  const name = objects.find((o) => o.name === object)?.name ?? (object === undefined ? (objects.find((o) => o.name === 'Lead') ?? objects[0])?.name : undefined) ?? null;
  const triggers = useLoad(name && `triggers ${name}`, () => api.call<TriggersView>('GET', withQuery(TRIGGERS, { object: name })));
  const describe = useDescribe(name);
  const [status, setStatus] = useState<Status>('all');
  const [chosen, setChosen] = useState<string | null>(null);
  // Only the numbers that were given: after a refused Update they are put on what the server has by then.
  const [edit, setEdit] = useState<{ readonly moment: TriggerMoment; readonly orders: Orders; readonly problem: string | null } | null>(null);
  const { busy, error, clear, run } = useRequest();
  const view = triggers.data;
  const was = edit && view ? numbered(view, edit.moment) : [];
  const now = edit ? withOrders(was, edit.orders) : [];
  const changes = changesOf(was, now);
  useUnsaved(changes.length > 0);

  const shown = { event, status };
  const show = (next: { readonly object?: string; readonly event?: TriggerEvent }): void => {
    setChosen(null);
    void navigate(`${pathTo('automations', EXPLORER, next.object ?? name!)}?event=${next.event ?? event}`, { replace: true });
  };
  const stop = (): void => { setEdit(null); clear(); triggers.reload(); };
  const save = (): void => void run(async () => {
    try {
      triggers.set(await api.call<TriggersView>('PUT', TRIGGERS, { object: name, changes }));
    } catch (refused) {
      triggers.reload();
      throw refused;
    }
    setEdit(null);
    toast({ variant: 'success', title: 'The order was updated.' });
  });
  const fieldLabel = (field: string): string => describe?.fields.find((f) => f.name === field)?.label ?? field;

  const momentColumn = (moment: TriggerMoment) => {
    const { title, when } = MOMENT_TITLES[moment];
    const flows = view!.flows.filter((f) => f.moment === moment && isShown(f, shown) && f.runsAtOnce);
    const steps = stepsOf(view!, event, moment);
    if (edit?.moment === moment) {
      const onScreen = now.filter((f) => isShown(f, shown) && f.runsAtOnce);
      const changed = new Set(changes.map((c) => c.name));
      return (
        <Column key={moment} title={title} when={when}>
          <EditList title={title} flows={onScreen} changed={changed} others={now.filter((f) => changed.has(f.name) && !onScreen.includes(f))} error={edit.problem ?? error} busy={busy} onCancel={stop} onSave={save}
            onNumber={(flow, order) => setEdit({ ...edit, orders: new Map([...edit.orders, [flow, order]]), problem: null })}
            onReorder={(wanted) => { const next = reordered(now, wanted); setEdit({ ...edit, orders: next ? ordersOf(was, next) : edit.orders, problem: next ? null : NO_PLACE }); }} />
        </Column>
      );
    }
    const can = flows.some((f) => !f.locked);
    const start = (): void => { clear(); setEdit({ moment, orders: new Map(), problem: null }); };
    return (
      <Column key={moment} title={title} when={when} actions={can ? <Button disabled={edit !== null} aria-label={`Edit Order: ${title}`} onClick={start}>Edit Order</Button> : null}>
        <ol className="fb-order-list">
          {flows.map((f, i) => <FlowCard key={f.name} flow={f} place={i + 1} chosen={chosen === f.name} onChoose={() => setChosen(f.name)} />)}
          {steps.map((s, i) => <StepCard key={s.id} step={s} place={flows.length + i + 1} />)}
        </ol>
        {flows.length + steps.length === 0 ? <p className="lb-weak fb-order-none">No automations.</p> : null}
      </Column>
    );
  };
  const pathColumn = (title: string, when: string, rows: readonly PathRow[], note: (row: PathRow) => string) => (
    <Column key={title} title={title} when={when}>
      <ul className="fb-order-list">{rows.map((r) => <FlowCard key={`${r.flow.name} ${r.path.name ?? ''}`} flow={r.flow} place={null} chosen={chosen === r.flow.name} onChoose={() => setChosen(r.flow.name)} note={note(r)} />)}</ul>
      {rows.length === 0 ? <p className="lb-weak fb-order-none">No automations.</p> : null}
    </Column>
  );
  const flow = view?.flows.find((f) => f.name === chosen) ?? null;
  return (
    <Frame section="automations">
      <Card flush className="lb-list">
        <ListHeader icon="utility:flow" objectLabel="Automations" title="Order of Automations" status="All automations of an object, in the order they run" actions={<Button onClick={() => go(pathTo('automations'))}>All Automations</Button>} />
        <div>
          <div className="lb-filters fb-order-filters">
            <Combobox label="Object" searchable disabled={edit !== null} value={name} onChange={(v) => v && show({ object: v })} options={objects.map((o) => ({ value: o.name, label: o.label, description: o.name }))} />
            <Combobox label="Trigger" disabled={edit !== null} value={event} onChange={(v) => v && show({ event: v as TriggerEvent })} options={EVENTS} />
            <Combobox label="Status" disabled={edit !== null} value={status} onChange={(v) => v && setStatus(v as Status)} options={STATUSES} />
          </div>
          {name === null ? <div className="lb-intro"><InlineAlert variant="error">There is no such object. Choose another one.</InlineAlert></div> : null}
          {triggers.error ? <div className="lb-intro"><InlineAlert variant="error">{triggers.error} <Button variant="base" onClick={triggers.reload}>Try again</Button></InlineAlert></div> : null}
          {view ? (
            <div className="fb-order">
              <div className="fb-order-columns">
                {momentsOf(event).map(momentColumn)}
                {event === 'Delete' ? null : pathColumn('Run Asynchronously', 'A moment after the record is saved, in no promised order', pathsOf(view, shown, true), () => 'Asynchronous path')}
                {event === 'Delete' ? null : pathColumn('Scheduled Paths', 'Later, each at its own time', pathsOf(view, shown, false), ({ path }) => `${path.label ?? path.name ?? ''}: ${pathTime(path, fieldLabel)}`)}
              </div>
              {flow ? <FlowDetails key={flow.name} flow={flow} disabled={edit !== null} onClose={() => setChosen(null)} onChanged={triggers.reload} /> : null}
            </div>
          ) : triggers.loading ? <div className="lb-wait"><Spinner /></div> : null}
        </div>
      </Card>
    </Frame>
  );
}
