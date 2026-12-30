import { useState } from 'react';
import { Button, Checkbox, CheckboxGroup, Combobox, DualListbox, Input, Modal, RadioGroup } from '../../../ui';
import { MANAGE_COLUMNS, type FieldDef, type LayoutRelatedList } from '../../engine';
import { useDescribe, useDesigns } from '../../frame/context';
import { columnOptions, fieldOptions } from '../shared';
import { withColumns, type Behavior, type SectionDraft, type Slot } from './model';
import { defaultColumns, rowObject, standardButtons, withButtons } from './related';
import { useAskToClose, useDiffers } from '../../frame/leave';

const Buttons = ({ onOk, onCancel }: { readonly onOk: () => void; readonly onCancel: () => void }) => <><Button onClick={onCancel}>Cancel</Button><Button variant="brand" onClick={onOk}>OK</Button></>;

export function SectionWindow({ section, onClose, onDone }: { readonly section: SectionDraft; readonly onClose: () => void; readonly onDone: (section: SectionDraft) => void }) {
  const [s, setS] = useState({ label: section.label, onDetail: section.onDetail, onEdit: section.onEdit, tabOrder: section.tabOrder, count: section.columns.length });
  const [tried, setTried] = useState(false);
  const done = (): void => {
    setTried(true);
    if (!s.label.trim()) return;
    const { count, ...rest } = s;
    onDone({ ...withColumns(section, count === 1 ? 1 : 2), ...rest, label: s.label.trim() });
  };
  const { close } = useAskToClose(useDiffers(s), onClose);
  return (
    <Modal title="Section Properties" onClose={close} footer={<Buttons onOk={done} onCancel={close} />}>
      <div className="lb-form">
        <Input label="Section Name" required autoFocus maxLength={80} value={s.label} error={tried && !s.label.trim() ? 'Complete this field.' : null} onChange={(label) => setS({ ...s, label })} />
        <fieldset className="lb-group"><legend className="slds-form-element__label">Display Section Header On</legend>
          <Checkbox label="Detail Page" checked={s.onDetail} onChange={(onDetail) => setS({ ...s, onDetail })} /><Checkbox label="Edit Page" checked={s.onEdit} onChange={(onEdit) => setS({ ...s, onEdit })} />
        </fieldset>
        <RadioGroup label="Layout" value={s.count === 1 ? '1' : '2'} options={[{ value: '1', label: '1-Column' }, { value: '2', label: '2-Column' }]} onChange={(v) => setS({ ...s, count: Number(v) })} />
        <RadioGroup label="Tab-key Order" disabled={s.count === 1} value={s.tabOrder} options={[{ value: 'leftRight', label: 'Left-Right' }, { value: 'topDown', label: 'Top-Down' }]} onChange={(tabOrder) => setS({ ...s, tabOrder })} />
      </div>
    </Modal>
  );
}

interface FieldWindowProps {
  readonly slot: Slot;
  readonly field: FieldDef | undefined;
  readonly onClose: () => void;
  readonly onDone: (behavior: Behavior) => void;
}
/** "Field Properties". A field that must always have a value, or can never be changed, shows its boxes locked. */
export function FieldWindow({ slot, field, onClose, onDone }: FieldWindowProps) {
  const [behavior, setBehavior] = useState(slot.behavior);
  const always = field?.required === true;
  const never = field?.updateable === false && field.createable === false;
  return (
    <Modal title="Field Properties" onClose={onClose} footer={<Buttons onOk={() => onDone(behavior)} onCancel={onClose} />}>
      <table className="lb-table ob-access">
        <thead><tr><th scope="col">Field</th><th scope="col">Read-Only</th><th scope="col">Required</th></tr></thead>
        <tbody><tr>
          <th scope="row">{field?.label ?? slot.field}</th>
          <td><Checkbox label="Read-Only" hideLabel disabled={always || never} checked={never || behavior === 'Readonly'} onChange={(on) => setBehavior(on ? 'Readonly' : 'Edit')} /></td>
          <td><Checkbox label="Required" hideLabel disabled={always || never} checked={always || behavior === 'Required'} onChange={(on) => setBehavior(on ? 'Required' : 'Edit')} /></td>
        </tr></tbody>
      </table>
      {always ? <p className="lb-weak">This field always needs a value, so it is required on every layout.</p> : never ? <p className="lb-weak">Sales Suite fills this field in, so it is always read-only.</p> : null}
    </Modal>
  );
}

export function LayoutWindow({ label, problemOf, onClose, onDone }: { readonly label: string; readonly problemOf: (label: string) => string | null; readonly onClose: () => void; readonly onDone: (label: string) => void }) {
  const [name, setName] = useState(label);
  const problem = name.trim() ? problemOf(name) : 'Complete this field.';
  const { close } = useAskToClose(useDiffers(name), onClose);
  return (
    <Modal title="Layout Properties" onClose={close} footer={<Buttons onOk={() => { if (!problem) onDone(name.trim()); }} onCancel={close} />}>
      <Input label="Page Layout Name" required autoFocus maxLength={80} value={name} error={problem} onChange={setName} />
    </Modal>
  );
}

interface ListWindowProps {
  readonly list: LayoutRelatedList;
  readonly label: string;
  readonly onClose: () => void;
  readonly onDone: (list: LayoutRelatedList) => void;
}
/** "Related List Properties": its columns, its order and its buttons. */
export function ListWindow({ list, label, onClose, onDone }: ListWindowProps) {
  const row = rowObject(list.relatedList);
  const describe = useDescribe(row);
  const standard = standardButtons(list.relatedList);
  const custom = (useDesigns(row ? 'button' : null, row).data ?? []).filter((b) => b.body['displayType'] === 'massActionButton').map((b) => ({ value: b.name, label: b.label }));
  const start = (l: LayoutRelatedList) => ({
    fields: l.fields ?? defaultColumns(l.relatedList), sortField: l.sortField ?? null, descending: l.sortOrder === 'Desc',
    shown: standard.map((b) => b.value).filter((b) => !l.excludeButtons?.includes(b)), custom: l.customButtons ?? [], label: l.label ?? '', manage: l.manage?.fields ?? MANAGE_COLUMNS,
  });
  const [s, setS] = useState(start(list));
  const manages = list.relatedList === 'CampaignMember.CampaignId';
  const fields = describe?.fields ?? [];
  const done = (): void => {
    const { sortField: _f, sortOrder: _o, fields: _c, label: _l, manage: _m, ...rest } = list;
    const manage = manages && s.manage.length > 0 && s.manage.join() !== MANAGE_COLUMNS.join();
    onDone(withButtons({ ...rest, ...(s.label.trim() && { label: s.label.trim() }), ...(manage && { manage: { fields: s.manage } }), ...(s.fields.length > 0 && { fields: s.fields }), ...(s.sortField && { sortField: s.sortField, sortOrder: s.descending ? 'Desc' as const : 'Asc' as const }) }, s.shown, s.custom));
  };
  const { close } = useAskToClose(useDiffers(s), onClose);
  return (
    <Modal title={`Related List Properties - ${label}`} size="medium" onClose={close} footer={<Buttons onOk={done} onCancel={close} />} footerStart={<Button onClick={() => setS(start({ relatedList: list.relatedList }))}>Revert to Defaults</Button>}>
      <div className="lb-form ob-short"><Input label="Name of the list" maxLength={80} placeholder={label} value={s.label} helpText="Leave it empty for the usual name." onChange={(name) => setS({ ...s, label: name })} /></div>
      {row === null ? <p>This list always shows the same columns.</p> : (
        <div className="lb-form">
          <h3 className="ob-bar">Columns</h3>
          <p>Select fields to display on the related list. You can also reorder the selected fields.</p>
          <DualListbox label="Columns" hideLabel rows={8} max={10} availableLabel="Available Fields" selectedLabel="Selected Fields" options={columnOptions(fields, list.fields ?? defaultColumns(list.relatedList), describe)} value={s.fields} onChange={(next) => setS({ ...s, fields: next })} />
          <div className="ob-pair">
            <Combobox label="Sort By" noneOption searchable options={fieldOptions(fields.filter((f) => !['encryptedstring', 'longtextarea', 'richtext', 'multipicklist'].includes(f.type)))} value={s.sortField} onChange={(sortField) => setS({ ...s, sortField })} />
            <RadioGroup label="Order" disabled={!s.sortField} value={s.descending ? 'desc' : 'asc'} options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} onChange={(v) => setS({ ...s, descending: v === 'desc' })} />
          </div>
        </div>
      )}
      {manages ? (
        <div className="lb-form">
          <h3 className="ob-bar">The window &quot;Manage Campaign Members&quot;</h3>
          <DualListbox label="Its columns" rows={8} availableLabel="Available Fields" selectedLabel="Selected Fields" options={columnOptions(fields, s.manage, describe)} value={s.manage} onChange={(next) => setS({ ...s, manage: next })} />
        </div>
      ) : null}
      {standard.length + custom.length + s.custom.length > 0 ? (
        <div className="lb-form">
          <h3 className="ob-bar">Buttons</h3>
          {standard.length > 0 ? <CheckboxGroup label="Standard Buttons" options={standard} value={s.shown} onChange={(shown) => setS({ ...s, shown })} /> : null}
          {custom.length + s.custom.length > 0 ? <DualListbox label="Custom Buttons" rows={4} availableLabel="Available Buttons" selectedLabel="Selected Buttons" options={custom} value={s.custom} onChange={(next) => setS({ ...s, custom: next })} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}
