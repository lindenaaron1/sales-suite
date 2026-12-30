import { useState, type ReactNode } from 'react';
import { fieldNamed, useAllowed, useDescribe, useSession } from '../../../sales/api/context';
import { RecordLookup } from '../../../sales/fields/FieldInput';
import { PeoplePicker } from '../../../team/PeoplePicker';
import { Checkbox, Combobox, FileCard, FileDrop, Icon, InlineAlert, RadioGroup, Tabs, cx, iconOr, type ListOption } from '../../../ui';
import type { ImportFieldsView, ReadChoice } from '../api';
import { MODES, type Mode } from '../words';
import type { chooseProblems, ImportDraft, ValueRule } from './draft';

const VALUES: readonly { readonly value: ValueRule; readonly label: string; readonly description: string }[] = [
  { value: 'replace', label: 'Replace what is there', description: 'A blank cell changes nothing.' },
  { value: 'fillOnly', label: 'Fill only empty fields', description: 'A field that has a value keeps it.' },
  { value: 'blankClears', label: 'Blank cells clear the field', description: 'Without this, a blank cell leaves the field as it is.' },
];
const ENCODINGS: readonly ListOption[] = [{ value: 'utf-8', label: 'Unicode (UTF-8)' }, { value: 'windows-1252', label: 'ISO-8859-1 (General US & Western European)' }, { value: 'utf-16le', label: 'Unicode (UTF-16)' }, { value: 'utf-16be', label: 'Unicode (UTF-16 Big Endian)' }];
const SEPARATORS: readonly ListOption[] = [{ value: ',', label: 'Comma' }, { value: '\t', label: 'Tab' }, { value: ';', label: 'Semicolon' }, { value: '|', label: 'Vertical bar' }];
const MATCHABLE = ['string', 'email', 'phone', 'url', 'picklist', 'double', 'int', 'currency', 'date'];

export interface FileChoice extends ReadChoice {
  readonly name: string;
  readonly size?: number;
  /** Absent for a file that an earlier visit left on the server. */
  readonly file?: File;
}

export interface ChooseStepProps {
  readonly draft: ImportDraft;
  readonly file: FileChoice | null;
  readonly fields: ImportFieldsView | null;
  readonly problems: ReturnType<typeof chooseProblems>;
  readonly onObject: (object: string) => void;
  readonly onChange: (change: Partial<ImportDraft>) => void;
  readonly onFile: (file: FileChoice | null) => void;
}

/** The first page of the wizard: three columns, each open once the one before it is answered. */
export function ChooseStep({ draft, file, fields, problems, onObject, onChange, onFile }: ChooseStepProps) {
  return (
    <div className="dt-columns">
      <Column title="What kind of data are you importing?" open error={problems.object}><Kinds value={draft.object} onChange={onObject} /></Column>
      <Column title="What do you want to do?" open={draft.object !== null} error={problems.mode}>
        <Actions draft={draft} fields={fields} error={problems.matchField} onChange={onChange} />
      </Column>
      <Column title="Where is your data located?" open={draft.mode !== null} error={problems.file}><Location file={file} onFile={onFile} /></Column>
    </div>
  );
}

function Column({ title, open, error, children }: { readonly title: string; readonly open: boolean; readonly error?: string; readonly children: ReactNode }) {
  return (
    <section className={cx('dt-column', !open && 'dt-column_closed')} aria-label={title}>
      <h3>{title}</h3>
      {open && error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {open ? children : null}
    </section>
  );
}

function Kinds({ value, onChange }: { readonly value: string | null; readonly onChange: (object: string) => void }) {
  const { objects: all } = useSession();
  const { may } = useAllowed();
  const objects = all.filter((o) => may(o.name, 'import'));
  const [tab, setTab] = useState(objects.find((o) => o.name === value)?.custom ? 'custom' : 'standard');
  const list = (custom: boolean): ReactNode => (
    <ul className="dt-kinds">
      {objects.filter((o) => o.custom === custom).sort((a, b) => a.labelPlural.localeCompare(b.labelPlural)).map((o) => (
        <li key={o.name}><button type="button" aria-pressed={o.name === value} onClick={() => onChange(o.name)}><Icon name={iconOr(o.icon, 'standard:entity')} size="small" />{o.labelPlural}</button></li>
      ))}
    </ul>
  );
  return <Tabs label="Kinds of objects" value={tab} onChange={setTab} tabs={[{ id: 'standard', label: 'Standard objects', content: list(false) }, { id: 'custom', label: 'Custom objects', content: list(true) }]} />;
}

function Actions({ draft, fields, error, onChange }: { readonly draft: ImportDraft; readonly fields: ImportFieldsView | null; readonly error?: string; readonly onChange: ChooseStepProps['onChange'] }) {
  const { objects } = useSession();
  const describe = useDescribe(draft.object);
  const members = useDescribe(fields?.hasCampaigns ? 'CampaignMember' : null);
  const object = objects.find((o) => o.name === draft.object);
  const { mode } = draft;
  const { team, program } = useAllowed();
  const adds = mode !== 'update';
  const picks = (of: typeof describe, name: string): readonly ListOption[] => (fieldNamed(of, name)?.picklist ?? []).filter((p) => p.active !== false).map((p) => ({ value: p.value, label: p.label }));
  const also = (fields?.fields ?? []).filter((f) => MATCHABLE.includes(f.type) && f.name !== draft.matchField).map((f) => ({ value: f.name, label: f.label }));
  return (
    <div className="dt-form">
      <RadioGroup<Mode> label="Action" hideLabel options={MODES} value={mode} onChange={(v) => onChange({ mode: v, matchField: v === 'insert' ? null : draft.matchField ?? fields?.matchFields[0]?.name ?? null })} />
      {mode && mode !== 'insert' ? (
        <>
          <Combobox label={`Match ${object?.label ?? 'record'} by`} required searchable options={(fields?.matchFields ?? []).map((f) => ({ value: f.name, label: f.label }))} value={draft.matchField} error={error}
            onChange={(v) => onChange({ matchField: v, ...(v === draft.alsoMatch && { alsoMatch: null }) })} />
          <Combobox label="And also by" searchable noneOption placeholder="--None--" options={also} value={draft.alsoMatch} helpText="A second field that must match too, such as City when a file holds several offices of one company." onChange={(v) => onChange({ alsoMatch: v })} />
          <RadioGroup<ValueRule> label="Values" options={VALUES} value={draft.values} onChange={(values) => onChange({ values })} />
        </>
      ) : null}
      {mode && adds && team && program.transfer && fieldNamed(describe, 'OwnerId') ? <PeoplePicker label="Give the new records to" none="Me" value={draft.ownerId ?? null} helpText="A column of the file that is mapped to the owner wins." onChange={(ownerId) => onChange({ ownerId })} /> : null}
      {mode && adds && fields?.hasLeadSource ? <Combobox label="Lead Source" noneOption options={picks(describe, 'LeadSource')} value={draft.leadSource} helpText="For new records whose row gives none." onChange={(leadSource) => onChange({ leadSource })} /> : null}
      {mode && fields?.hasCampaigns ? (
        <>
          <RecordLookup object="CampaignMember" field={{ name: 'CampaignId', referenceTo: ['Campaign'] }} label="Add to a campaign" value={draft.campaign?.id ?? null} name={draft.campaign?.name ?? ''} onChange={(id, name) => onChange({ campaign: id ? { id, name } : null })} />
          {draft.campaign ? <Combobox label="Member Status" noneOption options={picks(members, 'Status')} value={draft.campaignStatus} onChange={(campaignStatus) => onChange({ campaignStatus })} /> : null}
        </>
      ) : null}
      {mode ? (
        <>
          <Checkbox label="Run automations for new and updated records" checked={draft.runAutomations} onChange={(runAutomations) => onChange({ runAutomations })}
            helpText="Off, the automations made in the App Builder don't run for these rows." />
          <p className="dt-weak">Validation rules run for every row either way.</p>
        </>
      ) : null}
    </div>
  );
}

function Location({ file, onFile }: { readonly file: FileChoice | null; readonly onFile: ChooseStepProps['onFile'] }) {
  if (!file) {
    return (
      <div className="dt-form">
        <FileDrop label="Choose File" accept=".csv,.txt,.tsv,.xlsx" onFiles={([f]) => f && onFile({ file: f, name: f.name, size: f.size, encoding: null, separator: null })} />
        <p className="dt-weak">A CSV file or an Excel workbook (.xlsx, its first sheet), up to 50 MB. The first row holds the headings.</p>
      </div>
    );
  }
  return (
    <div className="dt-form">
      <FileCard name={file.name} size={file.size} onRemove={() => onFile(null)} />
      {file.file && !/\.xlsx$/i.test(file.name) ? (
        <>
          <Combobox label="Character Code" noneOption placeholder="Find out from the file" options={ENCODINGS} value={file.encoding} onChange={(encoding) => onFile({ ...file, encoding })} />
          <Combobox label="Values Separated By" noneOption placeholder="Find out from the file" options={SEPARATORS} value={file.separator} onChange={(separator) => onFile({ ...file, separator })} />
        </>
      ) : null}
    </div>
  );
}
