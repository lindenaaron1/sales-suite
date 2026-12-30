import { useState } from 'react';
import { Button, Card, DualListbox, Modal, Spinner, useToast } from '../../../ui';
import { partName } from '../../designs/names';
import { VersionsWindow } from '../../designs/windows';
import { buttonText, listButtonsAtFirst, type Design, type JsonObject, type ObjectDef } from '../../engine';
import { useDescribe, useDesigns, useSession } from '../../frame/context';
import { labelOf } from '../../../sales/fields/kinds';
import { columnOptions, SaveError, SetupCard, useOpenDesign, useSaveDesign } from '../shared';
import { useAskToClose, useDiffers } from '../../frame/leave';

interface PageProps { readonly object: ObjectDef }
interface SearchBody {
  readonly object?: string;
  readonly searchFields?: readonly string[];
  readonly searchResults?: { readonly fields?: readonly string[] };
  readonly lookupDialog?: { readonly fields?: readonly string[] };
}
type Part = 'searchResults' | 'lookupDialog' | 'searchFields';

const PARTS: readonly { readonly id: Part; readonly label: string; readonly about: string }[] = [
  { id: 'searchResults', label: 'Search Results', about: 'The columns that show in search results.' },
  { id: 'lookupDialog', label: 'Lookup Dialogs', about: 'The first of these that is not the name shows as the second line of each record in a lookup.' },
  { id: 'searchFields', label: 'Searched Fields', about: 'The fields that the search box at the top and the search page look in. The search box of a list looks in all text.' },
];
const SEARCHABLE: ReadonlySet<string> = new Set(['string', 'textarea', 'longtextarea', 'email', 'phone', 'url', 'autonumber', 'name']);
const fieldsOf = (body: SearchBody | undefined, part: Part): readonly string[] => (part === 'searchFields' ? body?.searchFields : body?.[part]?.fields) ?? [];
export function withFields(body: SearchBody, part: Part, fields: readonly string[]): JsonObject {
  return { ...body, [part]: part === 'searchFields' ? [...fields] : { ...body[part], fields: [...fields] } } as unknown as JsonObject;
}

/** An object has one search layout; a new object may have none yet. */
function useOnly(kind: 'searchLayout' | 'listViewButtons', object: string) {
  const list = useDesigns(kind, object);
  const found = list.data?.[0];
  const open = useOpenDesign(found ? { kind, name: found.name } : null);
  return { ready: list.data !== null && (!found || open.data !== null), error: list.error ?? open.error, design: found ? open.data : null, reload: () => { list.reload(); open.reload(); } };
}

export function SearchLayoutsPage({ object }: PageProps) {
  const describe = useDescribe(object.name);
  const { ready, error, design, reload } = useOnly('searchLayout', object.name);
  const [editing, setEditing] = useState<Part | null>(null);
  const [versions, setVersions] = useState(false);
  if (!ready) return <Card>{error ? <SaveError error={error} /> : <div className="lb-wait"><Spinner /></div>}</Card>;
  const body = (design?.body ?? {}) as SearchBody;
  return (
    <SetupCard over={object.label} title="Search Layouts" design={design} actions={design ? <Button onClick={() => setVersions(true)}>Versions</Button> : null}>
      <table className="lb-table">
        <thead><tr><th scope="col">Layout</th><th scope="col">Columns Displayed</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
        <tbody>
          {PARTS.map((p) => (
            <tr key={p.id}><th scope="row">{p.label}<br /><span className="lb-weak">{p.about}</span></th><td>{fieldsOf(body, p.id).map((f) => labelOf(describe, f)).join(', ') || <span className="lb-weak">{p.id === 'searchFields' ? 'All text fields' : 'None'}</span>}</td>
              <td className="ob-row-actions"><Button variant="base" disabled={design?.locked} aria-label={`Edit ${p.label}`} onClick={() => setEditing(p.id)}>Edit</Button></td></tr>
          ))}
        </tbody>
      </table>
      {editing ? <EditWindow object={object} part={editing} design={design} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} /> : null}
      {versions && design ? <VersionsWindow design={design} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); reload(); }} /> : null}
    </SetupCard>
  );
}

interface EditProps extends PageProps {
  readonly part: Part;
  readonly design: Design | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}
function EditWindow({ object, part, design, onClose, onSaved }: EditProps) {
  const toast = useToast();
  const describe = useDescribe(object.name);
  const { busy, error, save } = useSaveDesign();
  const body = (design?.body ?? { object: object.name }) as SearchBody;
  const [fields, setFields] = useState<readonly string[]>(fieldsOf(body, part));
  const { label } = PARTS.find((p) => p.id === part)!;
  const offered = (describe?.fields ?? []).filter((f) => f.type !== 'encryptedstring' && (part !== 'searchFields' || SEARCHABLE.has(f.type) || fieldsOf(body, part).includes(f.name)));
  const submit = (): void => save({ kind: 'searchLayout', name: design?.name ?? `${object.name}.Search`, label: design?.label ?? `${object.label} Search`, body: withFields(body, part, fields), baseVersion: design?.version ?? null, summary: `Changed ${label}` }, () => {
    toast({ variant: 'success', title: `${label} of ${object.labelPlural} was saved.` });
    onSaved();
  });
  const { close } = useAskToClose(useDiffers(fields), onClose);
  return (
    <Modal title={`Edit ${label}`} size="medium" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || fields.length === 0} onClick={submit}>Save</Button></>}>
      <SaveError error={error} />
      <DualListbox label={label} hideLabel availableLabel="Available Fields" selectedLabel="Selected Fields" rows={10} options={columnOptions(offered, fieldsOf(body, part), describe)} value={fields} onChange={setFields} />
    </Modal>
  );
}

/** The buttons a list of records can have. */
const LIST_BUTTONS: readonly { readonly value: string; readonly on?: readonly string[] }[] = [
  { value: 'New' }, { value: 'IntelligenceView', on: ['Lead', 'Contact', 'Account'] }, { value: 'Import' }, { value: 'AddToCampaign', on: ['Lead', 'Contact'] },
  { value: 'SendEmail', on: ['Lead', 'Contact'] }, { value: 'AddToActionableList', on: ['Lead', 'Contact', 'Account', 'Opportunity'] }, { value: 'AssignLabel' }, { value: 'PrintableView' },
];

/** "List View Button Layout": which buttons stand above the object's lists. */
export function ListViewButtonsPage({ object }: PageProps) {
  const { ready, error, design, reload } = useOnly('listViewButtons', object.name);
  if (!ready) return <Card>{error ? <SaveError error={error} /> : <div className="lb-wait"><Spinner /></div>}</Card>;
  return <ButtonLayout key={design?.version ?? 0} object={object} design={design} onSaved={reload} />;
}

function ButtonLayout({ object, design, onSaved }: PageProps & { readonly design: Design | null; readonly onSaved: () => void }) {
  const toast = useToast();
  const buttons = useDesigns('button', object.name);
  const { busy, error, save } = useSaveDesign();
  const [editing, setEditing] = useState<{ readonly standard: readonly string[]; readonly custom: readonly string[] } | null>(null);
  const [versions, setVersions] = useState(false);
  const list = (key: string): readonly string[] => { const v = design?.body[key]; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; };
  const now = { standard: design ? list('standardButtons') : listButtonsAtFirst(object), custom: list('customButtons') };
  const { close } = useAskToClose(editing !== null && JSON.stringify(editing) !== JSON.stringify(now), () => setEditing(null));
  const custom = (buttons.data ?? []).filter((b) => b.body['displayType'] === 'massActionButton').map((b) => ({ value: b.name, label: b.label }));
  const { labels } = useSession();
  const all = LIST_BUTTONS.map((b) => ({ ...b, label: buttonText(labels, b.value, 'list') ?? b.value }));
  const standard = all.filter((b) => !b.on || b.on.includes(object.name) || now.standard.includes(b.value));
  const words = (names: readonly string[], from: readonly { readonly value: string; readonly label: string }[]): string => names.map((n) => from.find((b) => b.value === n)?.label ?? partName(n)).join(', ');
  const submit = (): void => {
    if (!editing) return;
    save({ kind: 'listViewButtons', name: design?.name ?? `${object.name}.List View`, label: design?.label ?? `${object.label} List View`, body: { ...design?.body, object: object.name, standardButtons: [...editing.standard], customButtons: [...editing.custom] }, baseVersion: design?.version ?? null }, () => {
      toast({ variant: 'success', title: `The list view buttons of ${object.labelPlural} were saved.` });
      onSaved();
    });
  };
  return (
    <SetupCard over={object.label} title="List View Button Layout" design={design} actions={<><Button disabled={design?.locked} onClick={() => setEditing(now)}>Edit</Button>{design ? <Button onClick={() => setVersions(true)}>Versions</Button> : null}</>}>
      <table className="lb-table">
        <thead><tr><th scope="col">Layout</th><th scope="col">Standard Buttons</th><th scope="col">Custom Buttons</th></tr></thead>
        <tbody><tr><th scope="row">List View</th><td>{words(now.standard, all) || <span className="lb-weak">None</span>}</td><td>{words(now.custom, custom) || <span className="lb-weak">None</span>}</td></tr></tbody>
      </table>
      {editing ? (
        <Modal title="Edit List View Button Layout" size="medium" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={submit}>Save</Button></>}>
          <SaveError error={error} />
          <DualListbox label="Standard Buttons" rows={6} availableLabel="Available Buttons" selectedLabel="Selected Buttons" options={standard} value={editing.standard} onChange={(v) => setEditing({ ...editing, standard: v })} />
          <DualListbox label="Custom Buttons" rows={4} availableLabel="Available Buttons" selectedLabel="Selected Buttons" options={custom} value={editing.custom} onChange={(v) => setEditing({ ...editing, custom: v })} />
        </Modal>
      ) : null}
      {versions && design ? <VersionsWindow design={design} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); onSaved(); }} /> : null}
    </SetupCard>
  );
}
