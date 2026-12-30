import { useState } from 'react';
import type { AppDeleteCheck } from '../../../../packages/platform/src/api';
import type { AppPart, DeletedDesign } from '../../../../packages/platform/src/design-store/types';
import { Button, Checkbox, InlineAlert, Modal, Spinner, useToast } from '../../ui';
import type { BuilderApi } from '../api/client';
import { KINDS } from '../designs/names';
import { UsesList, useRequest } from '../designs/windows';
import type { Design } from '../engine';
import { useApi, useLoad, useReloadSession } from '../frame/context';

type Named = Pick<Design, 'name' | 'label'>;
type Parts = readonly AppPart[];
type Ids = ReadonlySet<string>;

const at = (app: string): string => `/builder/apps/${encodeURIComponent(app)}`;
export const appDeleteCheck = (api: BuilderApi, app: string): Promise<AppDeleteCheck> => api.call('POST', `${at(app)}/delete-check`, {});
export const deleteApp = (api: BuilderApi, app: string, parts: readonly string[], switchOff: boolean): Promise<DeletedDesign> => api.call('POST', `${at(app)}/delete`, { parts, switchOff });

/**
 * The ticks after one was changed. What a part that stays uses has to stay too; what goes takes along whatever uses it,
 * so that nothing is left that points nowhere.
 */
export function ticked(parts: Parts, before: Ids, id: string, on: boolean): Ids {
  const after = new Set(before);
  const open = [id];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const part = parts.find((p) => p.id === next);
    if (!part || part.always || (next !== id && after.has(next) === on)) continue;
    if (on) after.add(next); else after.delete(next);
    open.push(...(on ? part.usedBy : parts.filter((p) => p.usedBy.includes(part.id)).map((p) => p.id)));
  }
  return after;
}

/** The ticks after the list was read again. What is new in it was never looked at, so it stays, with whatever it uses. */
export function stillTicked(parts: Parts, before: Ids): Ids {
  const own = parts.filter((p) => !p.always);
  const kept: Ids = new Set(own.filter((p) => before.has(p.id)).map((p) => p.id));
  return own.filter((p) => !before.has(p.id)).reduce((ids, p) => ticked(parts, ids, p.id, false), kept);
}

const recordWords = (count: number): string => (count === 0 ? 'no records' : count === 1 ? '1 record' : `${count.toLocaleString('en-US')} records`);

function details(part: AppPart, records: number | undefined): string {
  const goes = (part.goes ?? []).map(({ kind, count }) => `${count} ${(count === 1 ? KINDS[kind].one : KINDS[kind].many).toLowerCase()}`);
  return [...(records === undefined ? [] : [recordWords(records)]), ...goes, ...(part.active ? ['active'] : [])].join(', ');
}

interface PartsListProps {
  readonly check: AppDeleteCheck;
  readonly chosen: Ids;
  readonly onChange: (chosen: Ids) => void;
}
/** Everything made only for the app, by kind, each with a tick. */
export function PartsList({ check: { parts, records }, chosen, onChange }: PartsListProps) {
  const own = parts.filter((p) => !p.always);
  const labelOf = new Map(own.map((p) => [p.id, p.label]));
  return (
    <>
      <div className="lb-buttons">
        <Button variant="base" onClick={() => onChange(new Set(own.map((p) => p.id)))}>Select All</Button>
        <Button variant="base" onClick={() => onChange(new Set())}>Clear All</Button>
        <span className="lb-weak">{chosen.size} of {own.length} selected</span>
      </div>
      {[...new Set(own.map((p) => p.kind))].map((kind) => {
        const those = own.filter((p) => p.kind === kind);
        return (
          <fieldset key={kind} className="lb-app-parts">
            <legend>{those.length === 1 ? KINDS[kind].one : KINDS[kind].many}</legend>
            {those.map((part) => {
              const more = details(part, records[part.id]);
              const staying = part.usedBy.filter((id) => labelOf.has(id) && !chosen.has(id)).map((id) => `"${labelOf.get(id)}"`);
              return (
                <div key={part.id}>
                  <Checkbox label={part.label} checked={chosen.has(part.id)} onChange={(on) => onChange(ticked(parts, chosen, part.id, on))} />
                  {more ? <span className="lb-weak">{more}</span> : null}
                  {!chosen.has(part.id) && staying.length > 0 ? <span className="lb-weak">Stays while it is used by {staying.join(', ')}</span> : null}
                </div>
              );
            })}
          </fieldset>
        );
      })}
    </>
  );
}

/** What the app shows but doesn't own. */
export function Staying({ check: { kept, fixed }, onLeave, onTaken }: { readonly check: AppDeleteCheck; readonly onLeave: () => void; readonly onTaken?: () => void }) {
  if (kept.length === 0 && fixed.length === 0) return null;
  return (
    <section className="lb-app-stays">
      <h3>These stay</h3>
      {kept.map((k) => (
        <div key={k.id}>
          <p><span className="lb-weak">{KINDS[k.kind].one}</span> <strong>{k.label}</strong> is also used elsewhere:</p>
          <UsesList uses={k.uses} onLeave={onLeave} taking={onTaken && { target: k, onTaken }} />
        </div>
      ))}
      {fixed.length > 0 ? <p>{fixed.join(', ')} came with the program.</p> : null}
    </section>
  );
}

export interface DeleteAppWindowProps {
  readonly app: Named;
  readonly onClose: () => void;
  readonly onDone: () => void;
}
/** Deletes an app with what was made only for it. Everything is ticked at first; without ticks only the app itself goes. */
export function DeleteAppWindow({ app, onClose, onDone }: DeleteAppWindowProps) {
  const api = useApi();
  const toast = useToast();
  const reloadSession = useReloadSession();
  const { data: check, error: failed, reload } = useLoad(`delete app ${app.name}`, () => appDeleteCheck(api, app.name));
  const [picked, setPicked] = useState<Ids | null>(null);
  const [switchOff, setSwitchOff] = useState(false);
  /** The ticks the last box was pressed for. */
  const [sureOf, setSureOf] = useState<string | null>(null);
  const { busy, error, run } = useRequest();
  if (check?.refused) {
    return <Modal title="Delete App" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}><InlineAlert variant="warning">{check.refused}</InlineAlert></Modal>;
  }
  const own = check?.parts.filter((p) => !p.always) ?? [];
  const chosen = picked ? stillTicked(own, picked) : new Set(own.map((p) => p.id));
  const key = [...chosen].sort().join();
  const sure = sureOf === key;
  const pick = (next: Ids): void => { setPicked(next); setSureOf(null); };
  const keepsObject = check?.kept.some((k) => k.kind === 'object') || own.some((p) => p.kind === 'object' && !chosen.has(p.id));
  const active = own.filter((p) => p.active && chosen.has(p.id));
  const records = own.reduce((sum, p) => sum + (chosen.has(p.id) ? check?.records[p.id] ?? 0 : 0), 0);
  const remove = (): void => void run(async () => {
    await deleteApp(api, app.name, [...chosen], active.length > 0 && switchOff);
    toast({ variant: 'success', title: `The app "${app.label}" was deleted.`, message: 'It stays in the bin for 15 days, with everything that was deleted with it.' });
    onDone();
    await reloadSession();
  });
  return (
    <Modal title="Delete App" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy || !check || !sure || (active.length > 0 && !switchOff)} onClick={remove}>Delete</Button></>}>
      {failed ?? error ? <InlineAlert variant="error">{failed ?? error}</InlineAlert> : null}
      {check ? (
        <>
          {own.length > 0 ? (
            <>
              <p>These were made only for "{app.label}". What is ticked is deleted with the app.</p>
              <PartsList check={check} chosen={chosen} onChange={pick} />
            </>
          ) : <p>Nothing else was made only for "{app.label}".</p>}
          <Staying check={check} onLeave={onClose} onTaken={() => { pick(chosen); reload(); }} />
          {keepsObject ? <p>An object that stays and has a tab in no other app can be opened again once an app has its tab.</p> : null}
          <p>The app's utility bar and page assignments always go with it. For 15 days you can bring everything back in one go: open the Bin and restore the app. After that it is erased, and can't be brought back.</p>
          {active.length > 0 ? <Checkbox label={`Switch off ${active.length === 1 ? 'the active automation' : `the ${active.length} active automations`}: ${active.map((p) => p.label).join(', ')}`} checked={switchOff} onChange={setSwitchOff} /> : null}
          <Checkbox label={chosen.size === 0 ? 'Yes, I want to delete the app.' : `Yes, I want to delete the app and what is ticked${records > 0 ? `, with ${recordWords(records)}` : ''}.`} checked={sure} onChange={(on) => setSureOf(on ? key : null)} />
        </>
      ) : failed ? null : <Spinner size="small" label="Looking what belongs to it" />}
    </Modal>
  );
}
