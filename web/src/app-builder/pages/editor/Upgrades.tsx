import { useState } from 'react';
import { Button, Combobox, InlineAlert, Modal, Spinner } from '../../../ui';
import { headerActions, setProperty, upgradeToDynamicForms, withUsualButtons, type LayoutBody, type PageBody } from '../../engine';
import { useDescribe, useDesigns } from '../../frame/context';
import { useObjectWords } from './preview';

export interface UpgradeProps {
  readonly page: PageBody;
  readonly identifier: string;
  /** The page layout the canvas shows now. */
  readonly layout: string | null;
  readonly onClose: () => void;
  readonly onDone: (next: PageBody, message: string) => void;
}

function useLayouts(object: string | null) {
  const layouts = useDesigns<LayoutBody>('layout', object);
  return { ...layouts, options: (layouts.data ?? []).map((l) => ({ value: l.name, label: l.label })) };
}

function LayoutChoice({ object, value, onChange }: { readonly object: string | null; readonly value: string | null; readonly onChange: (v: string | null) => void }) {
  const layouts = useLayouts(object);
  if (layouts.error) return <InlineAlert variant="error">{layouts.error}</InlineAlert>;
  return layouts.data ? <Combobox label="Page Layout" required options={layouts.options} value={value} onChange={onChange} /> : <Spinner size="small" />;
}

/** Record Detail to Field Sections: "Upgrade to Dynamic Forms". */
export function DynamicForms({ page, identifier, layout, onClose, onDone }: UpgradeProps) {
  const layouts = useLayouts(page.sobjectType);
  const [chosen, setChosen] = useState(layout);
  const source = layouts.data?.find((l) => l.name === chosen);
  const finish = (): void => { if (source) onDone(upgradeToDynamicForms(page, identifier, source.body), 'The Record Detail component was replaced by Field Sections.'); };
  return (
    <Modal title="Upgrade to Dynamic Forms" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!source} onClick={finish}>Finish</Button></>}>
      <div className="lb-form">
        <p>Take the sections and fields of a page layout onto this page. Each section becomes a Field Section that you can move, change and filter here. The page layout itself stays as it is.</p>
        <LayoutChoice object={page.sobjectType} value={chosen} onChange={setChosen} />
      </div>
    </Modal>
  );
}

const WAYS = [
  { id: 'migrate', title: 'Migrate', text: 'Start with actions from an existing page layout' },
  { id: 'scratch', title: 'Start from Scratch', text: 'Choose new actions in the App Builder' },
] as const;

/** The Highlights Panel's "Dynamic Actions": from a page layout, or from nothing. */
export function DynamicActions({ page, identifier, layout, onClose, onDone }: UpgradeProps) {
  const object = useObjectWords(page.sobjectType);
  const describe = useDescribe(page.sobjectType);
  const layouts = useLayouts(page.sobjectType);
  const [way, setWay] = useState<(typeof WAYS)[number]['id']>('migrate');
  const [step, setStep] = useState<1 | 2>(1);
  const [chosen, setChosen] = useState(layout);
  const source = layouts.data?.find((l) => l.name === chosen);
  const finish = (): void => {
    const names = way === 'migrate' && source && describe ? headerActions(page.sobjectType, withUsualButtons(describe, source.body)) : [];
    const on = setProperty(page, identifier, 'enableActionsConfiguration', true);
    onDone(setProperty(on, identifier, 'actionNames', names), 'The highlights panel now takes its actions from this page.');
  };
  return (
    <Modal title="Dynamic Actions" size="medium" onClose={onClose} footerStart={step === 2 ? <Button onClick={() => setStep(1)}>Back</Button> : undefined}
      footer={step === 1 ? <Button variant="brand" onClick={() => setStep(2)}>Next</Button> : <Button variant="brand" disabled={way === 'migrate' && !(source && describe)} onClick={finish}>Finish</Button>}>
      {step === 1 ? (
        <>
          <h3 className="lb-heading">More Flexible Dynamic Actions Customization</h3>
          <p>Migrate actions from an existing page layout or choose new actions in the App Builder. Add actions by:</p>
          <div className="lb-cards" role="radiogroup" aria-label="Add actions by">
            {WAYS.map((w) => (
              <label key={w.id} className={w.id === way ? 'lb-card lb-card_on' : 'lb-card'}>
                <input type="radio" name="dynamic actions" className="slds-assistive-text" checked={w.id === way} onChange={() => setWay(w.id)} /><strong>{w.title}</strong><span>{w.text}</span>
              </label>
            ))}
          </div>
        </>
      ) : way === 'migrate' ? (
        <div className="lb-form"><p>Choose the {object.one} page layout whose actions you want to start with.</p><LayoutChoice object={page.sobjectType} value={chosen} onChange={setChosen} /></div>
      ) : (
        <><h3 className="lb-heading">Choose Actions in the App Builder</h3><p>Click Finish to start adding actions in the Highlights Panel properties pane.</p></>
      )}
    </Modal>
  );
}
