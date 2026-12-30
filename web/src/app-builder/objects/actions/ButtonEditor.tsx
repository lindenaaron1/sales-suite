import { useRef, useState } from 'react';
import { Button, Checkbox, RadioGroup, Textarea, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { apiNameProblem, partName } from '../../designs/names';
import { DeleteWindow, NameFields, VersionsWindow } from '../../designs/windows';
import type { JsonObject, ObjectDef } from '../../engine';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { insertAt } from '../formula/FormulaEditor';
import { InsertField } from '../formula/InsertField';
import { Opened, SetupCard, useDraftOf, useGoSaved, useOpenDesign, useSaveDesign } from '../shared';
import { DISPLAY_TYPES, urlProblem, type ButtonBody } from './model';

interface PageProps { readonly object: ObjectDef }

/** "New Button or Link", and the same page to change one. */
export function ButtonPage({ object, name }: PageProps & { readonly name: string }) {
  const loaded = useOpenDesign<ButtonBody>(name === 'new' ? null : { kind: 'button', name: `${object.name}.${name}` });
  if (name === 'new') return <Editor object={object} design={null} onSaved={() => undefined} />;
  return <Opened of={loaded}>{(design) => <Editor object={object} design={design} onSaved={loaded.reload} />}</Opened>;
}

interface EditorProps extends PageProps {
  readonly design: OpenDesign<ButtonBody> | null;
  readonly onSaved: () => void;
}
function Editor({ object, design, onSaved }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const { busy, error, save } = useSaveDesign();
  const b = design?.body;
  const { draft, set, dirty } = useDraftOf({
    label: design?.label ?? '', name: design ? partName(design.name) : '', description: b?.description ?? '', displayType: b?.displayType ?? 'button' as ButtonBody['displayType'], openType: b?.openType ?? 'newWindow' as ButtonBody['openType'],
    needsRows: b?.requireRowSelection ?? true, url: b?.url ?? '',
  }, `${design?.version ?? 0}`);
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState<'field' | 'delete' | 'versions' | null>(null);
  const url = useRef<HTMLTextAreaElement | null>(null);
  useUnsaved(dirty);
  const locked = design?.locked === true;
  const list = pathTo('objects', object.name, 'actions');
  const change = (more: Partial<typeof draft>): void => set((d) => ({ ...d, ...more }));
  const submit = (): void => {
    setTried(true);
    if (!draft.label.trim() || (!design && apiNameProblem(draft.name)) || urlProblem(draft.url)) return;
    const { description: _d, requireRowSelection: _r, ...kept } = (b ?? { availability: 'online', linkType: 'url' }) as unknown as JsonObject;
    const label = draft.label.trim();
    const body: JsonObject = {
      ...kept, masterLabel: label, displayType: draft.displayType, openType: draft.openType, url: draft.url.trim(), ...(draft.displayType === 'massActionButton' && { requireRowSelection: draft.needsRows }),
      ...(draft.description.trim() && { description: draft.description.trim() }),
    };
    save({ kind: 'button', name: design?.name ?? `${object.name}.${draft.name}`, label, body, baseVersion: design?.version ?? null }, (saved) => {
      toast({ variant: 'success', title: `"${label}" was saved.`, ...(!design && { message: draft.displayType === 'massActionButton' ? 'Add it to the list view buttons to show it.' : 'Add it to a page layout or a page to show it.' }) });
      if (design) onSaved();
      else goSaved(pathTo('objects', object.name, 'buttons', partName(saved.name)));
    });
  };
  const insert = (path: string): void => {
    setOpen(null);
    const words = `{!${path.startsWith('$') ? path : `${object.name}.${path}`}}`;
    change({ url: insertAt(draft.url, url.current?.selectionStart ?? draft.url.length, url.current?.selectionEnd ?? draft.url.length, words).text });
  };
  const buttons = locked ? <Button onClick={() => setOpen('versions')}>Versions</Button> : (
    <>
      <Button variant="brand" disabled={busy || !dirty} onClick={submit}>Save</Button>
      {design ? <><Button onClick={() => setOpen('versions')}>Versions</Button><Button onClick={() => setOpen('delete')}>Delete</Button></> : null}
      <Button disabled={busy} onClick={() => go(list)}>Cancel</Button>
    </>
  );
  return (
    <SetupCard over={`${object.label} Custom Button or Link`} title={design?.label ?? 'New Button or Link'} back={{ label: `${object.label} Buttons, Links, and Actions`, to: list }} actions={buttons} design={design} error={error}>
      <div className="lb-form">
        {locked ? null : <div className="ob-narrow"><NameFields label={draft.label} name={draft.name} nameLabel="Name" nameLocked={design ? 'The name stays as it is. Use Rename in the list to change it.' : null} showProblems={tried} onChange={change} /></div>}
        <Textarea label="Description" readOnly={locked} maxLength={1000} value={draft.description} onChange={(description) => change({ description })} />
        <RadioGroup label="Display Type" required disabled={locked} options={DISPLAY_TYPES} value={draft.displayType} onChange={(displayType) => change({ displayType })} />
        {draft.displayType === 'massActionButton' ? <Checkbox label="Display Checkboxes (for Multi-Record Selection)" disabled={locked} checked={draft.needsRows} onChange={(needsRows) => change({ needsRows })} /> : null}
        <RadioGroup label="Behavior" required disabled={locked} options={[{ value: 'newWindow', label: 'Display in new window' }, { value: 'replace', label: 'Display in existing window without sidebar or header' }]} value={draft.openType} onChange={(openType) => change({ openType })} />
        <h3 className="ob-bar">URL</h3>
        {locked ? null : <div className="ob-buttons"><Button onClick={() => setOpen('field')}>Insert Field</Button></div>}
        <Textarea ref={url} className="ob-formula-text" label="URL" required readOnly={locked} rows={4} hint="Fields go in as {!Lead.Company} and are filled in when somebody clicks." value={draft.url} error={tried ? urlProblem(draft.url) : null} onChange={(v) => change({ url: v })} />
      </div>
      <footer className="ob-foot ob-buttons">{buttons}</footer>
      {open === 'field' ? <InsertField object={object.name} onClose={() => setOpen(null)} onInsert={insert} /> : null}
      {open === 'delete' && design ? <DeleteWindow design={design} onClose={() => setOpen(null)} onDone={() => goSaved(list)} /> : null}
      {open === 'versions' && design ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={() => { setOpen(null); onSaved(); }} /> : null}
    </SetupCard>
  );
}
