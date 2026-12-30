import { useState } from 'react';
import { Button, Checkbox, InlineAlert, Input, Modal, ProgressBar, Textarea, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { DesignTable } from '../../designs/DesignTable';
import { objectOf } from '../../designs/names';
import { VersionsWindow } from '../../designs/windows';
import type { Design, JsonObject, ObjectDef, PageBody } from '../../engine';
import { useDescribe, useDesigns, useMoment, usePersonName, useReloadSession } from '../../frame/context';
import { useAskToClose, useDiffers, useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { Facts, Opened, SaveError, SetupCard, Tick, useOpenDesign, useSaveDesign } from '../shared';
import { DeleteObjectWindow } from './DeleteObject';

const text = (body: JsonObject, key: string): string => (typeof body[key] === 'string' ? body[key] : '');
const on = (body: JsonObject, key: string, or = false): boolean => (typeof body[key] === 'boolean' ? body[key] : or);

/** The first page of an object: its names and what it can do. */
export function DetailsPage({ object }: { readonly object: ObjectDef }) {
  const loaded = useOpenDesign({ kind: 'object', name: object.name });
  return <Opened of={loaded}>{(d) => <Details object={object} design={d} reload={loaded.reload} />}</Opened>;
}

function Details({ object, design, reload }: { readonly object: ObjectDef; readonly design: OpenDesign; readonly reload: () => void }) {
  const person = usePersonName();
  const moment = useMoment();
  const go = useGo();
  const [open, setOpen] = useState<'edit' | 'versions' | 'delete' | null>(null);
  const { body } = design;
  const nameField = body['nameField'] as JsonObject | undefined;
  const auto = nameField?.['type'] === 'AutoNumber';
  return (
    <SetupCard title="Details" design={design} actions={<><Button disabled={design.locked} onClick={() => setOpen('edit')}>Edit</Button>{object.custom ? <Button disabled={design.locked} onClick={() => setOpen('delete')}>Delete</Button> : null}<Button onClick={() => setOpen('versions')}>Versions</Button></>}>
      <Facts rows={[
        ['API Name', object.name], ['Type', object.custom ? 'Custom' : 'Standard'], ['Singular Label', design.label], ['Plural Label', text(body, 'pluralLabel') || object.labelPlural], ['Description', text(body, 'description')],
        ['Record Name', `${text(nameField ?? {}, 'label') || 'Name'} (${auto ? `Auto Number, ${text(nameField!, 'displayFormat')}` : 'Text'})`],
        ['Enable Activities', <Tick key="a" on={on(body, 'enableActivities')} label="Enable Activities" />], ['Track Field History', <Tick key="h" on={on(body, 'enableHistory')} label="Track Field History" />],
        ['Allow Search', <Tick key="s" on={object.searchable} label="Allow Search" />], ['Last Modified By', `${person(design.updatedBy)}, ${moment(design.updatedAt)}`],
      ]} />
      {open === 'edit' ? <EditWindow object={object} design={design} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} /> : null}
      {open === 'delete' ? <DeleteObjectWindow object={design} onClose={() => setOpen(null)} onDone={() => go(pathTo('objects'))} /> : null}
      {open === 'versions' ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={() => { setOpen(null); reload(); }} /> : null}
    </SetupCard>
  );
}

interface EditProps {
  readonly object: ObjectDef;
  readonly design: OpenDesign;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}
function EditWindow({ object, design, onClose, onSaved }: EditProps) {
  const toast = useToast();
  const reloadSession = useReloadSession();
  const { busy, error, save } = useSaveDesign();
  const { body } = design;
  const nameField = (body['nameField'] ?? {}) as JsonObject;
  const [o, setO] = useState({
    label: design.label, plural: text(body, 'pluralLabel') || object.labelPlural, description: text(body, 'description'), recordName: text(nameField, 'label') || 'Name', activities: on(body, 'enableActivities'),
    history: on(body, 'enableHistory'), searchable: object.searchable,
  });
  const [tried, setTried] = useState(false);
  const change = (more: Partial<typeof o>): void => setO((now) => ({ ...now, ...more }));
  const needed = (value: string): string | null => (tried && !value.trim() ? 'Complete this field.' : null);
  const submit = (): void => {
    setTried(true);
    if (!o.label.trim() || !o.plural.trim() || !o.recordName.trim()) return;
    const next: JsonObject = {
      ...body, label: o.label.trim(), pluralLabel: o.plural.trim(), description: o.description.trim() || null, enableActivities: o.activities, enableHistory: o.history, nameField: { ...nameField, label: o.recordName.trim() },
      ...((o.searchable !== object.searchable || body['enableSearch'] !== undefined) && { enableSearch: o.searchable }),
    };
    save({ kind: 'object', name: design.name, label: o.label.trim(), body: next, baseVersion: design.version, summary: `Changed the details of ${design.label}` }, () => {
      toast({ variant: 'success', title: `"${o.label.trim()}" was saved.` });
      void reloadSession();
      onSaved();
    });
  };
  const { close } = useAskToClose(useDiffers(o), onClose);
  return (
    <Modal title={`Edit ${object.label}`} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={submit}>Save</Button></>}>
      <div className="lb-form">
        <SaveError error={error} />
        <Input label="Label" required autoFocus maxLength={40} value={o.label} error={needed(o.label)} onChange={(label) => change({ label })} />
        <Input label="Plural Label" required maxLength={40} value={o.plural} error={needed(o.plural)} onChange={(plural) => change({ plural })} />
        <Input label="Record Name" required maxLength={80} value={o.recordName} error={needed(o.recordName)} onChange={(recordName) => change({ recordName })} />
        <Textarea label="Description" maxLength={1000} value={o.description} onChange={(description) => change({ description })} />
        <Checkbox label="Allow Activities" checked={o.activities} onChange={(activities) => change({ activities })} />
        <Checkbox label="Track Field History" checked={o.history} onChange={(history) => change({ history })} />
        <Checkbox label="Allow Search" checked={o.searchable} onChange={(searchable) => change({ searchable })} />
      </div>
    </Modal>
  );
}

/** The record pages of the object; they open in Pages. */
export function RecordPagesPage({ object }: { readonly object: ObjectDef }) {
  const go = useGo();
  const [only] = useState(() => (d: Design<PageBody>) => d.body.sobjectType === object.name);
  return (
    <DesignTable<PageBody> kind="page" over={null} title="Record Pages" only={only} onNew={() => go(`${pathTo('pages', 'new')}?object=${object.name}`)}
      columns={[{ id: 'active', label: 'Active', sortable: true, noMenu: true, width: 90, text: (d) => (d.activeVersion === null ? 'No' : 'Yes'), render: (d) => <Tick on={d.activeVersion !== null} label="Active" /> }]} />
  );
}

/** From this many fields on, the page warns. It is only a warning. */
const WARN_AT = 100;
const warnAt = (body: JsonObject | undefined): number => (typeof body?.['fieldWarningAt'] === 'number' ? body['fieldWarningAt'] : WARN_AT);

export function LimitsPage({ object }: { readonly object: ObjectDef }) {
  const toast = useToast();
  const describe = useDescribe(object.name);
  const loaded = useOpenDesign({ kind: 'object', name: object.name });
  const rules = useDesigns('validationRule', object.name).data?.length ?? 0;
  const lists = useDesigns('listView', object.name).data?.filter((d) => objectOf(d.name) === object.name).length ?? 0;
  const { busy, error, save } = useSaveDesign();
  const [typed, setTyped] = useState<number | null | undefined>(undefined);
  const custom = describe?.fields.filter((f) => f.custom).length ?? 0;
  const count = (type: string): number => describe?.fields.filter((f) => f.type === type).length ?? 0;
  return (
    <Opened of={loaded}>
      {(design) => {
        const limit = warnAt(design.body);
        const value = typed === undefined ? limit : typed;
        const submit = (): void => save({ kind: 'object', name: design.name, label: design.label, body: { ...design.body, fieldWarningAt: value ?? 0 }, baseVersion: design.version, summary: `Warns from ${value ?? 0} custom fields on` }, () => {
          toast({ variant: 'success', title: 'The warning was saved.' });
          setTyped(undefined);
          loaded.reload();
        });
        return (
          <SetupCard title="Object Limits" design={design} error={error}>
            {limit > 0 && custom >= limit ? <InlineAlert variant="warning">{object.label} has {custom} custom fields. You asked to be warned from {limit} on. You can still add more.</InlineAlert> : null}
            <table className="lb-table">
              <thead><tr><th scope="col">Item</th><th scope="col">Usage</th><th scope="col">Warn at</th></tr></thead>
              <tbody>
                <tr><th scope="row">Custom Fields</th><td>{custom}{limit > 0 ? <ProgressBar thin label="Custom fields used" value={Math.min(100, Math.round((custom / limit) * 100))} /> : null}</td><td>{limit > 0 ? limit : 'Never'}</td></tr>
                <tr><th scope="row">Formula Fields</th><td>{count('formula')}</td><td /></tr>
                <tr><th scope="row">Roll-Up Summary Fields</th><td>{count('rollup')}</td><td /></tr>
                <tr><th scope="row">Custom Relationship Fields</th><td>{describe?.fields.filter((f) => f.custom && f.type === 'reference').length ?? 0}</td><td /></tr>
                <tr><th scope="row">Validation Rules</th><td>{rules}</td><td /></tr>
                <tr><th scope="row">List Views</th><td>{lists}</td><td /></tr>
              </tbody>
            </table>
            {design.locked ? null : (
              <div className="ob-inline"><Input type="number" label="Warn from this many custom fields on" hint="0 never warns." min={0} max={2000} scale={0} value={value} onChange={setTyped} /><Button disabled={busy || value === null || value === limit} onClick={submit}>Save</Button></div>
            )}
          </SetupCard>
        );
      }}
    </Opened>
  );
}
