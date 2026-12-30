import { useMemo, useState, type Dispatch } from 'react';
import { BuilderToolbar, Button, ButtonGroup, ButtonIcon, Combobox, Icon, Lookup, type LookupItem } from '../../../ui';
import { useCrm, useLoad, useSession } from '../../frame/context';
import { findItem } from '../../engine';
import type { Zoom } from './Canvas';
import { useObjectWords } from './preview';
import type { EditorAction, EditorState } from './state';
import { isPart, pasteSpot } from './tree';

export interface ToolbarProps {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  readonly readOnly: boolean;
  readonly zoom: Zoom;
  readonly onZoom: (zoom: Zoom) => void;
  /** The record on the canvas. */
  readonly record: LookupItem | null;
  readonly onRecord: (id: string | null) => void;
  readonly onRefresh: () => void;
  /** The number of things Analyze would say; a triangle shows when there are any. */
  readonly advice: number;
  readonly onAnalyze: () => void;
  readonly onActivation: () => void;
  readonly canActivate: boolean;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly onSave: () => void;
}

/** A tab or a section goes with its component; it is never cut or copied alone. */
export function clipboardReady({ now, selected, target, clip }: EditorState): { readonly copy: boolean; readonly paste: boolean } {
  const item = selected === null ? undefined : findItem(now.body, selected);
  return { copy: item !== undefined && !(item.component && isPart(item.component.componentName)), paste: clip !== null && pasteSpot(now.body, target ?? selected, clip) !== null };
}

export function Toolbar({ state, dispatch, readOnly, zoom, onZoom, record, onRecord, onRefresh, advice, onAnalyze, onActivation, canActivate, dirty, saving, onSave }: ToolbarProps) {
  const { copy, paste } = clipboardReady(state);
  const object = state.now.body.sobjectType;
  return (
    <BuilderToolbar
      start={<>
        <ButtonGroup label="Undo and redo">
          <ButtonIcon icon="utility:undo" label="Undo" variant="border-filled" disabled={readOnly || state.past.length === 0} onClick={() => dispatch({ type: 'undo' })} />
          <ButtonIcon icon="utility:redo" label="Redo" variant="border-filled" disabled={readOnly || state.future.length === 0} onClick={() => dispatch({ type: 'redo' })} />
        </ButtonGroup>
        <ButtonGroup label="Cut, copy and paste">
          <ButtonIcon icon="utility:cut" label="Cut" variant="border-filled" disabled={readOnly || !copy} onClick={() => dispatch({ type: 'cut' })} />
          <ButtonIcon icon="utility:copy" label="Copy" variant="border-filled" disabled={!copy} onClick={() => dispatch({ type: 'copy' })} />
          <ButtonIcon icon="utility:paste" label="Paste" variant="border-filled" disabled={readOnly || !paste} onClick={() => dispatch({ type: 'paste' })} />
        </ButtonGroup>
      </>}
      center={<>
        <div className="lb-view lb-view_device"><Icon name="utility:desktop" size="xx-small" /><Combobox hideLabel label="Change Preview Device" options={[{ value: 'desktop', label: 'Desktop' }]} value="desktop" onChange={() => undefined} /></div>
        <div className="lb-view"><Combobox hideLabel label="Zoom" options={[{ value: 'shrink', label: 'Shrink To View' }, { value: 'full', label: '100%' }]} value={zoom} onChange={(v) => v && onZoom(v as Zoom)} /></div>
        {object ? <PreviewRecord key={object} object={object} record={record} onRecord={onRecord} /> : null}
        <ButtonIcon icon="utility:refresh" label="Refresh Canvas" variant="border-filled" onClick={onRefresh} />
      </>}
      end={<>
        <Button onClick={onAnalyze} title={advice ? `${advice} recommendations` : undefined}>Analyze{advice ? <Icon name="utility:warning" size="xx-small" title="There are recommendations" className="lb-advised" /> : null}</Button>
        <Button disabled={!canActivate} onClick={onActivation}>Activation...</Button>
        <Button variant="brand" disabled={readOnly || saving || !dirty} onClick={onSave}>Save</Button>
      </>}
    />
  );
}

function PreviewRecord({ object, record, onRecord }: { readonly object: string; readonly record: LookupItem | null; readonly onRecord: (id: string) => void }) {
  const crm = useCrm();
  const words = useObjectWords(object);
  const nameField = useSession().objects.find((o) => o.name === object)?.nameField ?? 'Name';
  const [asked, setAsked] = useState('');
  const item = useMemo(() => (r: { readonly id: string; readonly values: Readonly<Record<string, unknown>> }): LookupItem => ({ id: r.id, label: String(r.values[nameField] ?? r.id) }), [nameField]);
  const recent = useLoad(`preview recent ${object}`, async () => (await crm.recent(object)).map(item));
  const found = useLoad(asked && `preview find ${object} ${asked}`, async () => (await crm.query({ object, fields: [nameField], search: asked, limit: 10 })).records.map(item));
  // The canvas keeps the record it has until another one is chosen.
  const [cleared, setCleared] = useState(false);
  const choose = (r: LookupItem | null): void => { setCleared(r === null); if (r) onRecord(r.id); };
  return <div className="lb-preview-record"><Lookup hideLabel label="Preview with record" objectPlural={words.many} placeholder="Preview with record..." value={cleared ? null : record} onChange={choose} onSearch={setAsked} results={found.data ?? []} recent={recent.data ?? []} loading={found.loading} /></div>;
}
