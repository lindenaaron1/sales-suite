import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BuilderHeader, Button, DragArea, InlineAlert, Modal, useToast, type MenuEntry } from '../../../ui';
import type { Design } from '../../engine';
import { useChangedElsewhere } from '../../frame/changed-elsewhere';
import { useAskToLeave, useUnsaved } from '../../frame/leave';
import { FlowCanvas } from '../canvas/Canvas';
import { DebugPanel } from '../debug/DebugPanel';
import { START, text } from '../model/body';
import { insertElement } from '../model/edit';
import { newElement, type Tool } from '../model/kinds';
import type { LockedPart } from '../model/locks';
import { editFlow, isDirty, openFlow, type FlowDraft } from '../model/state';
import { ElementPanel } from '../panels/ElementPanel';
import { ResourceWindow } from '../resources/ResourceWindow';
import { ScreenEditor } from '../screens/ScreenEditor';
import { Toolbox } from '../toolbox/Toolbox';
import { EditorProvider } from './context';
import { FlowToolbar } from './FlowToolbar';
import { Problems } from './Problems';
import { pastePlace, SHORTCUTS, useShortcuts } from './shortcuts';
import { useCheck, useFlowSave, useOwners } from './useFlowSave';
import { useRemove } from './useRemove';
import { CompareWindow, FlowVersions, PropertiesWindow, SaveAsWindow } from './windows';

/** What the page loads before the editor opens. */
export interface LoadedFlow {
  /** The newest version as the server has it; null for a flow that was never saved. */
  readonly design: Design | null;
  readonly draft: FlowDraft;
  /** The version on the canvas. */
  readonly shown: number | null;
  readonly locks: readonly LockedPart[];
  readonly readOnly: string | null;
}
export interface FlowEditorProps extends LoadedFlow {
  readonly onBack: () => void;
  readonly onNew: () => void;
  readonly onGoTo: (name: string, version?: number) => void;
  readonly onSaved: (design: Design) => void;
  /** A copy was saved under its own name. */
  readonly onSavedCopy: (design: Design) => void;
  readonly onReload: () => void;
}
type Window = { readonly what: 'save'; readonly start: 'first' | 'version' | 'flow' } | { readonly what: 'versions' | 'properties' | 'help' } | { readonly what: 'compare'; readonly version: number };
type Left = 'toolbox' | 'problems' | 'debug' | 'run';

export function FlowEditor({ design: opened, draft, shown: openedVersion, locks, readOnly, onBack, onNew, onGoTo, onSaved, onSavedCopy, onReload }: FlowEditorProps) {
  const toast = useToast();
  const ask = useAskToLeave();
  const [design, setDesign] = useState(opened);
  const [shown, setShown] = useState(openedVersion);
  const [state, dispatch] = useReducer(editFlow, null, () => openFlow({ draft, isNew: opened === null, locks, readOnly }));
  const { body } = state.now;
  const name = design?.name ?? '';
  const dirty = readOnly === null && isDirty(state);
  // A new flow with nothing in it is no loss.
  useUnsaved(dirty && !(design === null && state.past.length === 0));

  const elsewhere = useChangedElsewhere(shown === design?.version ? design : null, dirty, onReload);

  const [left, setLeft] = useState<Left>('toolbox');
  const [window_, setWindow] = useState<Window | null>(null);
  const [screen, setScreen] = useState<string | null>(null);
  const [resource, setResource] = useState<{ readonly name: string | null; readonly then?: (name: string) => void } | null>(null);
  const [width, setWidth] = useState(400);
  const [show, setShow] = useState<{ readonly name: string; readonly at: number } | null>(null);
  const close = (): void => setWindow(null);

  const { refused } = state;
  useEffect(() => { if (refused) toast({ variant: 'error', title: 'This can\'t be changed.', message: refused.reason }); }, [refused, toast]);

  const now = useRef(state.now);
  now.current = state.now;
  const saving = useFlowSave(design?.version ?? null, (saved, { how, draft: kept }) => {
    if (how === 'flow' && design !== null) { onSavedCopy(saved); return; }
    // "Save as" can carry another label or description than the canvas.
    if (kept !== now.current && state.now === now.current) dispatch({ type: 'edit', body: kept.body, label: kept.label });
    dispatch({ type: 'saved', draft: kept, locks });
    setDesign(saved);
    setShown(saved.version);
    close();
    onSaved(saved);
  });
  const active = design !== null && design.activeVersion === shown;
  const save = (): void => {
    if (!dirty || saving.busy) return;
    if (design === null) setWindow({ what: 'save', start: 'first' });
    else if (active) setWindow({ what: 'save', start: 'version' });
    else void saving.save({ how: 'version', name, draft: state.now });
  };
  const activate = async (version: number | null): Promise<void> => {
    if (!design) return;
    const changed = await saving.activate(design, version);
    if (changed) setDesign(changed);
  };

  const { remove, window: removing } = useRemove(state, dispatch);
  useShortcuts({ state, dispatch, onSave: save, onRemove: remove });
  const checked = name || 'New_Flow';
  // The first save asks for the label; until then its absence is no error.
  const check = useCheck(checked, name ? state.now : { ...state.now, label: state.now.label || 'New Automation' });
  const ownerOf = useOwners(body);
  const marks = useMemo(() => {
    const map = new Map<string, 'error' | 'warning'>();
    for (const p of check.problems) {
      const at = ownerOf(p.at);
      if (at !== null && map.get(at) !== 'error') map.set(at, p.severity === 'error' ? 'error' : 'warning');
    }
    return map;
  }, [check.problems, ownerOf]);
  const errors = check.problems.filter((p) => p.severity === 'error').length;

  const select = (element: string): void => { dispatch({ type: 'select', names: [element] }); setShow((s) => ({ name: element, at: (s?.at ?? 0) + 1 })); };
  const add = (tool: Tool): void => {
    const element = newElement(body, tool);
    const made = text(element.node['name']);
    dispatch({ type: 'edit', body: insertElement(body, pastePlace(state), element), select: made });
    setShow((s) => ({ name: made, at: (s?.at ?? 0) + 1 }));
    if (tool.id === 'Screen') setScreen(made);
  };
  const title = `${state.now.label || 'New Automation'}${shown === null ? '' : ` - V${shown}`}`;
  const versions: MenuEntry[] = [
    ...(design ? [{ id: 'versions', label: 'All Versions', onSelect: () => setWindow({ what: 'versions' }) }, ...(shown !== design.version ? [{ id: 'newest', label: `Open the Newest (Version ${design.version})`, onSelect: () => onGoTo(name) }] : [])] : [{ id: 'none', label: 'Not saved yet', disabled: true }]),
    { type: 'divider' }, { id: 'new', label: 'New Automation', onSelect: onNew },
  ];
  const { newer } = saving;
  const chosen = state.selected.length === 1 ? state.selected[0]! : null;
  return (
    <EditorProvider name={checked} state={state} dispatch={dispatch} newResource={(then) => setResource({ name: null, ...(then && { then }) })} editResource={(n) => setResource({ name: n })}>
      <div className="lb-builder fb-editor">
        <BuilderHeader name="Automations" icon="utility:flow" onBack={onBack} backLabel="Back" menus={[{ id: 'versions', label: 'Versions', items: versions }]} title={title} onHelp={() => setWindow({ what: 'help' })} />
        <FlowToolbar state={state} dispatch={dispatch} design={design} shown={shown} dirty={dirty} busy={saving.busy} errors={errors} warnings={check.problems.length - errors}
          onCut={() => { const names = state.selected.filter((n) => n !== START); dispatch({ type: 'copy', names }); remove(names); }} onProblems={() => setLeft(left === 'problems' ? 'toolbox' : 'problems')} onProperties={() => setWindow({ what: 'properties' })}
          onRun={() => setLeft('run')} onDebug={() => setLeft('debug')} onSave={save} onSaveAs={(start) => setWindow({ what: 'save', start })} onActivate={(v) => void activate(v)} />
        <DragArea>
          <div className="lb-builder-body">
            {left === 'problems' ? <Problems check={check} ownerOf={ownerOf} onShow={select} onClose={() => setLeft('toolbox')} />
              : left === 'debug' || left === 'run' ? <DebugPanel key={left} mode={left} version={dirty ? null : shown} onShow={select} onClose={() => setLeft('toolbox')} /> : <Toolbox onAdd={add} onShow={select} />}
            <div className="lb-builder-middle">
              {readOnly !== null ? <InlineAlert variant="info">{readOnly}</InlineAlert> : active && dirty ? (
                <InlineAlert variant="info">You can't save changes to the active version of an automation, but you can save them as a new version. <Button variant="base" onClick={() => setWindow({ what: 'save', start: 'version' })}>Save As New Version</Button></InlineAlert>
              ) : null}
              {elsewhere}
              {saving.error && window_?.what !== 'save' ? <InlineAlert variant="error">{saving.error} <Button variant="base" onClick={saving.clear}>Dismiss</Button></InlineAlert> : null}
              <FlowCanvas marks={marks} show={show} onDelete={remove} onOpenScreen={setScreen} />
            </div>
            {chosen !== null ? <ElementPanel key={state.panel} name={chosen} width={width} onResize={setWidth} onClose={() => dispatch({ type: 'select', names: [] })} onDelete={(n) => remove([n])} onOpenScreen={setScreen} /> : null}
          </div>
        </DragArea>
      </div>
      {removing}
      {screen !== null ? <ScreenEditor key={screen} name={screen} onClose={() => setScreen(null)} /> : null}
      {resource ? <ResourceWindow name={resource.name} onClose={() => setResource(null)} onMade={(made) => { resource.then?.(made); }} /> : null}
      {window_?.what === 'save' ? <SaveAsWindow name={name} draft={state.now} start={window_.start} busy={saving.busy} error={saving.error} onClose={() => { saving.clear(); close(); }} onSave={(wanted) => void saving.save(wanted)} /> : null}
      {window_?.what === 'properties' ? <PropertiesWindow design={design && shown !== null ? { ...design, version: shown } : null} onClose={close} /> : null}
      {window_?.what === 'versions' && design && shown !== null ? <FlowVersions design={design} shown={shown} newest={design.version} onClose={close} onOpen={(v) => { close(); onGoTo(name, v); }} onCompare={(version) => setWindow({ what: 'compare', version })} /> : null}
      {window_?.what === 'compare' && design ? <CompareWindow design={design} shown={state.now} shownWords={dirty ? 'the canvas' : `version ${shown}`} version={window_.version} onClose={close} onBack={() => setWindow({ what: 'versions' })} /> : null}
      {newer ? (
        <Modal title="A newer version was saved" onClose={saving.clear} footerStart={<Button onClick={() => { saving.clear(); ask(onReload); }}>Open the Newer Version</Button>}
          footer={<><Button onClick={saving.clear}>Cancel</Button><Button variant="brand" disabled={saving.busy} onClick={() => void saving.save(newer.wanted, newer.version)}>Save Mine</Button></>}>
          <p>Someone saved version {newer.version} of this automation while you were working on it. Save yours on top of it, or open the newer one and lose your changes. Both stay under Versions.</p>
        </Modal>
      ) : null}
      {window_?.what === 'help' ? <Help onClose={close} /> : null}
    </EditorProvider>
  );
}

const Help = ({ onClose }: { readonly onClose: () => void }) => (
  <Modal title="Automations Help" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Close</Button>}>
    <p>Click a + on the canvas to add an element, click an element to set it up at the right, and try the automation with Debug. Each save is a version of its own; the automation runs the version you activate.</p>
    <table className="lb-table"><thead><tr><th scope="col">Keys</th><th scope="col">What they do</th></tr></thead><tbody>{SHORTCUTS.map((s) => <tr key={s.keys}><th scope="row">{s.keys}</th><td>{s.text}</td></tr>)}</tbody></table>
  </Modal>
);
