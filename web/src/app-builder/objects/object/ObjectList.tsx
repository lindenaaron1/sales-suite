import { useState } from 'react';
import { Button, Checkbox, Combobox, ICON_NAMES, Icon, iconOr, InlineAlert, Input, Modal, RadioGroup, Textarea, useToast, type Column } from '../../../ui';
import { DesignTable } from '../../designs/DesignTable';
import { apiNameFrom, apiNameProblem } from '../../designs/names';
import { useRequest } from '../../designs/windows';
import type { Design, JsonObject } from '../../engine';
import { useFormApi, useReloadSession, useSession } from '../../frame/context';
import { Frame } from '../../frame/Frame';
import { useAskToClose, useDiffers, useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { DeletedObjects, DeleteObjectWindow } from './DeleteObject';

const isCustom = (d: Design<JsonObject>): boolean => d.name.endsWith('__c');
const text = (d: Design<JsonObject>, key: string): string => (typeof d.body[key] === 'string' ? d.body[key] : '');
const COLUMNS: readonly Column<Design<JsonObject>>[] = [
  { id: 'type', label: 'Type', sortable: true, noMenu: true, width: 140, text: (d) => (isCustom(d) ? 'Custom Object' : 'Standard Object'), render: (d) => (isCustom(d) ? 'Custom Object' : 'Standard Object') },
  { id: 'description', label: 'Description', noMenu: true, width: 150, text: (d) => text(d, 'description'), render: (d) => text(d, 'description') },
];

/** Every object, "Create Custom Object" and "Deleted Objects". */
export function ObjectList() {
  const [making, setMaking] = useState(false);
  return (
    <Frame section="objects">
      <DesignTable<JsonObject> kind="object" over="App Builder" title="Objects and Fields" columns={COLUMNS} fixed={{ clone: true, rename: true }} newLabel="Create Custom Object" onNew={() => setMaking(true)}
        deletion={(d) => (isCustom(d) ? (window) => <DeleteObjectWindow object={d} {...window} /> : null)} buttons={(reload) => <DeletedObjects onChange={reload} />} />
      {making ? <NewObjectWindow onClose={() => setMaking(false)} /> : null}
    </Frame>
  );
}

const CUSTOM_ICONS = ICON_NAMES.custom.map((n) => `custom:${n}` as const);

function NewObjectWindow({ onClose }: { readonly onClose: () => void }) {
  const api = useFormApi();
  const go = useGo();
  const toast = useToast();
  const { objects } = useSession();
  const reload = useReloadSession();
  const { busy, error, run } = useRequest();
  const [o, setO] = useState({ label: '', plural: '', name: '', description: '', icon: 'custom:custom1' as string, recordName: '', type: 'Text' as 'Text' | 'AutoNumber', format: '', start: '1', activities: false, history: false, searchable: true });
  const [ownName, setOwnName] = useState(false);
  const [tried, setTried] = useState(false);
  const change = (more: Partial<typeof o>): void => setO((now) => ({ ...now, ...more }));
  const needed = (value: string): string | null => (tried && !value.trim() ? 'Complete this field.' : null);
  const taken = objects.some((x) => x.name.toLowerCase() === `${o.name}__c`.toLowerCase());
  const nameWrong = apiNameProblem(o.name) ?? (o.name.length > 40 ? 'The API name can have 40 characters at most.' : taken ? `There is already an object named ${o.name}__c.` : null);
  const formatWrong = o.type !== 'AutoNumber' ? null : (o.format.match(/\{0+\}/g) ?? []).length === 1 ? null : 'The display format needs one number place, such as {0000}.';
  const startWrong = o.type !== 'AutoNumber' || /^\d{1,9}$/.test(o.start) ? null : 'Enter a whole number.';
  const save = (): void => {
    setTried(true);
    if (!o.label.trim() || !o.plural.trim() || !o.recordName.trim() || nameWrong || formatWrong || startWrong) return;
    void run(async () => {
      const made = await api.call<Design>('POST', '/builder/objects', {
        name: `${o.name}__c`, label: o.label.trim(), pluralLabel: o.plural.trim(), description: o.description.trim(), icon: o.icon, allowActivities: o.activities, trackHistory: o.history, searchable: o.searchable,
        nameField: { label: o.recordName.trim(), type: o.type, ...(o.type === 'AutoNumber' && { displayFormat: o.format.trim(), startingNumber: Number(o.start) }) },
      });
      toast({ variant: 'success', title: `The object "${made.label}" was created.`, message: 'It has a page layout, a list view, a record page and a tab. Add the tab to an app under Apps.' });
      await reload();
      saved();
      go(pathTo('objects', made.name));
    });
  };
  const { close, saved } = useAskToClose(useDiffers(o), onClose);
  return (
    <Modal title="New Custom Object" size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <h3 className="ob-bar">Custom Object Information</h3>
        <Input label="Label" required autoFocus maxLength={40} hint="Example: Account" value={o.label} error={needed(o.label)}
          onChange={(label) => change({ label, ...(!ownName && { name: apiNameFrom(label).slice(0, 40) }), ...(o.recordName === '' || o.recordName === `${o.label} Name` ? { recordName: label ? `${label} Name` : '' } : {}) })} />
        <Input label="Plural Label" required maxLength={40} hint="Example: Accounts" value={o.plural} error={needed(o.plural)} onChange={(plural) => change({ plural })} />
        <Input label="Object Name" required maxLength={40} hint={`API name: ${o.name || '…'}__c`} helpText="The name that formulas, automations and other designs use. It can't be changed later." value={o.name} error={tried ? nameWrong : null} onChange={(name) => { setOwnName(name !== ''); change({ name }); }} />
        <Textarea label="Description" maxLength={1000} value={o.description} onChange={(description) => change({ description })} />
        <div className="ob-icon-choice"><Icon name={iconOr(o.icon, 'standard:entity')} size="medium" /><Combobox label="Icon" searchable options={CUSTOM_ICONS.map((n) => ({ value: n, label: n.replace('custom:custom', 'Icon '), icon: n }))} value={o.icon} onChange={(icon) => icon && change({ icon })} /></div>
        <h3 className="ob-bar">Enter Record Name Label and Format</h3>
        <p className="lb-weak">Every record has a name. It shows in lists, on pages, in searches and wherever another record points to it. It is a text you type, such as "Shop Name", or a number the program counts up.</p>
        <Input label="Record Name" required maxLength={80} value={o.recordName} error={needed(o.recordName)} onChange={(recordName) => change({ recordName })} />
        <RadioGroup label="Data Type" value={o.type} options={[{ value: 'Text', label: 'Text' }, { value: 'AutoNumber', label: 'Auto Number' }]} onChange={(type) => change({ type })} />
        {o.type === 'AutoNumber' ? (
          <>
            <Input label="Display Format" required hint="Example: A-{0000}" value={o.format} error={tried ? formatWrong : null} onChange={(format) => change({ format })} />
            <Input label="Starting Number" required value={o.start} error={tried ? startWrong : null} onChange={(start) => change({ start })} />
          </>
        ) : null}
        <h3 className="ob-bar">Optional Features</h3>
        <Checkbox label="Allow Activities" checked={o.activities} onChange={(activities) => change({ activities })} />
        <Checkbox label="Track Field History" checked={o.history} onChange={(history) => change({ history })} />
        <h3 className="ob-bar">Search Status</h3>
        <Checkbox label="Allow Search" checked={o.searchable} onChange={(searchable) => change({ searchable })} />
      </div>
    </Modal>
  );
}
