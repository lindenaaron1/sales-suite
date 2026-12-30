import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Illustration, Spinner } from '../../ui';
import { messageOf } from '../api/client';
import type { Design, JsonObject } from '../engine';
import { useApi } from '../frame/context';
import type { SectionProps } from '../frame/Frame';
import { useAskToLeave, useGo } from '../frame/leave';
import { NewerLook } from '../frame/NewerLook';
import { pathTo } from '../frame/routes';
import { FlowEditor, type LoadedFlow } from './editor/FlowEditor';
import { EXPLORER } from './explorer/paths';
import { TriggerExplorer } from './explorer/TriggerExplorer';
import { AutomationList, NewAutomation } from './list/AutomationList';
import { newFlow, type NewFlowType } from './model/create';
import './styles/flow.css';

const NEW = 'new';
interface Opened { readonly key: number; readonly flow: LoadedFlow }

/** `/app-builder/automations`: the list; with `trigger-explorer` behind it: their order; with a name: the editor. */
export default function Automations({ rest: [name, object] }: SectionProps) {
  return name === EXPLORER ? <NewerLook><TriggerExplorer object={object} /></NewerLook> : <Flows name={name} />;
}

/** `?version=` opens an older version. */
function Flows({ name }: { readonly name: string | undefined }) {
  const go = useGo();
  const navigate = useNavigate();
  const ask = useAskToLeave();
  const api = useApi();
  const { search } = useLocation();
  const version = Number(new URLSearchParams(search).get('version')) || null;
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [turn, setTurn] = useState(0);
  const count = useRef(0);
  /** The flow the editor holds, so that its first save, which gives it an address, does not load it again. */
  const held = useRef<string | null>(null);
  const wanted = name === undefined || name === NEW ? null : `${name}?${version ?? ''}`;

  useEffect(() => {
    if (name === undefined) {
      // Back in the list: opened again, an automation comes from the server and not as it was before its saves.
      held.current = null;
      setOpened(null);
      return;
    }
    if (wanted === null || held.current === wanted) return;
    let current = true;
    setOpened(null);
    setError(null);
    held.current = null;
    const ref = { kind: 'flow', name } as const;
    const load = async (): Promise<LoadedFlow> => {
      const design = await api.design<JsonObject>(ref);
      const old = version !== null && version !== design.version ? await api.design<JsonObject>(ref, version) : null;
      return { design, draft: { label: (old ?? design).label, body: (old ?? design).body }, shown: (old ?? design).version, locks: design.lockedParts ?? [], readOnly: design.locked ? design.lockReason ?? 'This automation is locked, so it can only be looked at.' : null };
    };
    load().then((flow) => {
      if (!current) return;
      held.current = wanted;
      setOpened({ key: ++count.current, flow });
    }, (e: unknown) => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, [api, wanted, name, version, turn]);

  const create = (type: NewFlowType): void => {
    setChoosing(false);
    held.current = NEW;
    setOpened({ key: ++count.current, flow: { design: null, draft: newFlow(type), shown: null, locks: [], readOnly: null } });
    go(pathTo('automations', NEW));
  };
  // Not useGo: at this moment the editor still counts as unsaved.
  const show = (design: Design): void => void navigate(pathTo('automations', design.name), { replace: true });
  // From the state only: after a first save `held` is ahead of the address, and the editor must stay through that moment.
  const showing = opened && (name === NEW ? opened.flow.design === null : name !== undefined);
  return (
    <>
      {showing ? (
        <NewerLook><FlowEditor key={opened.key} {...opened.flow} onBack={() => go(pathTo('automations'))} onNew={() => ask(() => setChoosing(true))} onGoTo={(flow, at) => go(`${pathTo('automations', flow)}${at ? `?version=${at}` : ''}`)}
          onSaved={(design) => { held.current = `${design.name}?`; if (design.name !== name || version !== null) show(design); }} onSavedCopy={show} onReload={() => { held.current = null; if (version === null) setTurn((t) => t + 1); else go(pathTo('automations', name!)); }} /></NewerLook>
      ) : wanted !== null ? (
        <div className="lb-alone">{error ? <Illustration picture="none" title="The automation could not be opened." action={<Button onClick={() => go(pathTo('automations'))}>All Automations</Button>}>{error}</Illustration> : <Spinner label="Opening the automation" />}</div>
      ) : <AutomationList onNew={() => setChoosing(true)} />}
      {choosing ? <NewAutomation onClose={() => setChoosing(false)} onCreate={create} /> : null}
    </>
  );
}
