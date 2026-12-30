import { useState } from 'react';
import { Button, Combobox, InlineAlert, Input, Modal, Tabs } from '../../ui';
import { apiNameFrom, PAGE_TYPES } from '../designs/names';
import { defaultHomePage, defaultRecordPages, newPage, templatesFor, templateNamed, type PageBody } from '../engine';
import { useSession } from '../frame/context';
import type { PageDraft } from './editor/state';
import { Picker, TemplatePicker, TemplatePicture } from './TemplatePicker';
import { useAskToClose, useDiffers } from '../frame/leave';

type PageType = PageBody['type'];
const TYPES: readonly { readonly id: PageType; readonly text: string }[] = [
  { id: 'AppPage', text: 'Build a page of its own, opened from a tab of an app.' },
  { id: 'HomePage', text: 'Build the page that opens first in an app.' },
  { id: 'RecordPage', text: 'Build the page that shows one record.' },
];
const FIRST_TEMPLATE: Readonly<Record<PageType, string>> = { RecordPage: 'flexipage:recordHomeTemplateDesktop', HomePage: 'home:desktopTemplate', AppPage: '' };

export interface NewPageWizardProps {
  /** Starts with a record page of this object. */
  readonly object?: string | null;
  readonly onClose: () => void;
  /** The page is made on the screen only; Save keeps it. */
  readonly onDone: (draft: PageDraft) => void;
}

/** "Create a new page": the type, the label and object, then a template or a copy of a standard page. */
export function NewPageWizard({ object: about = null, onClose, onDone }: NewPageWizardProps) {
  const { objects } = useSession();
  const [step, setStep] = useState<1 | 2 | 3>(about ? 2 : 1);
  const [type, setType] = useState<PageType>(about ? 'RecordPage' : 'AppPage');
  const [label, setLabel] = useState('');
  const [object, setObject] = useState<string | null>(about);
  const [tried, setTried] = useState(false);
  const [from, setFrom] = useState<'template' | 'clone'>('template');
  const [template, setTemplate] = useState<string | null>(null);
  const [cloned, setCloned] = useState<string | null>(null);

  const templates = templatesFor(type);
  const chosenObject = objects.find((o) => o.name === object);
  const defaults = type === 'RecordPage' ? (chosenObject ? defaultRecordPages(chosenObject) : []) : type === 'HomePage' ? [{ name: 'Standard_Home_Page', label: 'Standard Home Page', body: defaultHomePage() }] : [];
  const standard = defaults.find((d) => d.name === cloned);
  const labelled = label.trim() !== '' && (type !== 'RecordPage' || object !== null);

  const toTemplates = (): void => {
    setTried(true);
    if (!labelled) return;
    setTemplate((t) => (templates.some((x) => x.name === t) ? t : FIRST_TEMPLATE[type] || templates[0]?.name || null));
    setCloned(defaults[0]?.name ?? null);
    setStep(3);
  };
  const finish = (): void => {
    const name = apiNameFrom(label);
    saved();
    if (from === 'clone' && standard) onDone({ name, body: { ...standard.body, masterLabel: label.trim() } });
    else if (template) onDone({ name, body: newPage({ type, object, label: label.trim(), template }) });
  };
  const templateTab = { id: 'template', label: 'CHOOSE PAGE TEMPLATE', content: <TemplatePicker templates={templates} value={template} onChange={setTemplate} /> };
  const cloneTab = {
    id: 'clone', label: 'CLONE A STANDARD PAGE',
    content: (
      <Picker heading={`STANDARD (${defaults.length})`} items={defaults.map((d) => ({ id: d.name, label: d.label, devices: 'Desktop' as const }))} value={cloned} onChange={setCloned}>
        {standard ? <><TemplatePicture template={templateNamed(standard.body.template.name)!} /><h3>{standard.label}</h3><p>Starts with the components of this page. You can change all of them.</p></> : null}
      </Picker>
    ),
  };
  const { close, saved } = useAskToClose(useDiffers(label, object), onClose);
  return (
    <Modal title="Create a new page" size="medium" onClose={close} requiredNote={step === 2} footerStart={step > 1 ? <Button onClick={() => setStep(step === 3 ? 2 : 1)}>Back</Button> : undefined}
      footer={step === 1 ? <Button variant="brand" onClick={() => setStep(2)}>Next</Button> : step === 2 ? <Button variant="brand" onClick={toTemplates}>Next</Button> : <Button variant="brand" disabled={from === 'clone' ? !standard : !template} onClick={finish}>Done</Button>}>
      <div className="lb-steps lb-steps_tall">
      {step === 1 ? (
        <Picker heading="Page Types" items={TYPES.map((t) => ({ id: t.id, label: PAGE_TYPES[t.id] }))} value={type} onChange={(v) => { setType(v as PageType); setObject(null); setFrom('template'); }}>
          <TemplatePicture template={templateNamed(FIRST_TEMPLATE[type]) ?? templatesFor(type)[0]!} />
          <h3>{PAGE_TYPES[type]}</h3>
          <p>{TYPES.find((t) => t.id === type)!.text}</p>
        </Picker>
      ) : null}
      {step === 2 ? (
        <div className="lb-form">
          <Input label="Label" required autoFocus value={label} maxLength={80} onChange={setLabel} error={tried && !label.trim() ? 'Complete this field.' : null} />
          {type === 'RecordPage' ? <Combobox label="Object" required searchable placeholder="Search objects..." options={objects.map((o) => ({ value: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label))} value={object} onChange={setObject} error={tried && !object ? 'Complete this field.' : null} /> : null}
        </div>
      ) : null}
      {step === 3 ? <Tabs label="How to start" tabs={defaults.length ? [templateTab, cloneTab] : [templateTab]} value={from} onChange={(v) => setFrom(v as typeof from)} /> : null}
      {step === 3 && templates.length === 0 ? <InlineAlert variant="error">There is no template for this type of page.</InlineAlert> : null}
      </div>
    </Modal>
  );
}
