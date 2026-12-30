import { useState } from 'react';
import { VIEW_NAMES, VIEWS } from '../../sales/calendar/dates';
import { bodyOfTab, type TabBody } from '../../sales/nav/tabs';
import { Button, Combobox, ICON_NAMES, Input, Textarea } from '../../ui';
import type { OpenDesign } from '../api/client';
import { VersionsWindow } from '../designs/windows';
import type { JsonObject } from '../engine';
import { useReloadSession, useSession } from '../frame/context';
import { useUnsaved } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { Go, Opened, SetupCard, useDraftOf, useOpenDesign, useSaveDesign } from '../objects/shared';

const ICONS = [...ICON_NAMES.standard.map((n) => `standard:${n}` as const), ...ICON_NAMES.custom.map((n) => `custom:${n}` as const)].map((n) => ({ value: n, label: n.replace(/^\w+:/, '').replace(/_/g, ' '), icon: n }));
const ADDRESS = /^(https?:\/\/|\/(?!\/))/i;

export function TabPage({ name }: { readonly name: string }) {
  const loaded = useOpenDesign<TabBody>({ kind: 'tab', name });
  return <Opened of={loaded}>{(design) => <TabEditor key={design.version} design={design} onSaved={loaded.reload} />}</Opened>;
}

/** What a tab is called in every app that shows it, and its picture. */
function TabEditor({ design, onSaved }: { readonly design: OpenDesign<TabBody>; readonly onSaved: () => void }) {
  const { objects } = useSession();
  const reloadSession = useReloadSession();
  const { busy, error, save } = useSaveDesign();
  const [versions, setVersions] = useState(false);
  const { object, page, url, icon, description, view } = bodyOfTab(design as OpenDesign<unknown> as OpenDesign);
  // The tab of a custom object has null where nothing was chosen.
  const { draft, set, dirty } = useDraftOf({ label: design.label, icon: icon ?? null, description: description ?? '', url: url ?? '', view: view ?? 'week' }, `${design.version}`);
  useUnsaved(dirty);
  const isCalendar = object === 'Event';
  const problem = !draft.label.trim() ? 'Give the tab a name.' : url !== undefined && !ADDRESS.test(draft.url) ? 'Type a web address (https://...) or a page of this site (/...).' : null;
  const submit = (): void => {
    const { label: _, url: address, view: opens, icon: picture, ...rest } = draft;
    const body = { ...design.body, ...rest, label: draft.label.trim(), ...(picture && { icon: picture }), ...(url !== undefined && { url: address }), ...(isCalendar && { view: opens }) };
    save({ kind: 'tab', name: design.name, label: body.label, body: body as unknown as JsonObject, baseVersion: design.version }, () => { onSaved(); void reloadSession(); });
  };
  return (
    <SetupCard over="Tab" title={design.label} back={{ label: 'Apps', to: pathTo('apps') }} design={design} error={dirty && problem ? problem : error}
      actions={<>{design.locked ? null : <Button variant="brand" disabled={busy || !dirty || problem !== null} onClick={submit}>Save</Button>}<Button onClick={() => setVersions(true)}>Versions</Button></>}>
      <div className="lb-form ob-short">
        <p>{page ? <>This tab opens the page <Go to={pathTo('pages', page)}>{page}</Go>.</> : object ? <>This tab opens {isCalendar ? 'the calendar' : <>the lists of <Go to={pathTo('objects', object)}>{objects.find((o) => o.name === object)?.labelPlural ?? object}</Go></>}.</> : null} Which apps show it, and in which order, is under Navigation Items of each app.</p>
        <Input label="Tab Label" required maxLength={80} disabled={design.locked} value={draft.label} onChange={(label) => set((d) => ({ ...d, label }))} />
        <Combobox label="Icon" searchable disabled={design.locked} options={ICONS} value={draft.icon} onChange={(next) => next && set((d) => ({ ...d, icon: next }))} />
        {url !== undefined ? <Input label="Web Address" required disabled={design.locked} value={draft.url} onChange={(next) => set((d) => ({ ...d, url: next }))} /> : null}
        {isCalendar ? <Combobox label="Opens on" disabled={design.locked} options={VIEWS.map((value) => ({ value, label: VIEW_NAMES[value] }))} value={draft.view} onChange={(next) => next && set((d) => ({ ...d, view: next as typeof d.view }))} /> : null}
        <Textarea label="Description" maxLength={1000} disabled={design.locked} value={draft.description} onChange={(next) => set((d) => ({ ...d, description: next }))} />
      </div>
      {versions ? <VersionsWindow design={design} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); onSaved(); void reloadSession(); }} /> : null}
    </SetupCard>
  );
}
