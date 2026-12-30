import { useState } from 'react';
import { Button, Checkbox, Icon, InlineAlert, Modal, ProgressIndicator } from '../../../ui';
import type { PageAssignment } from '../../api/client';
import type { Design, PageAssignmentBody } from '../../engine';
import type { AppBody } from '../../apps/body';

export interface AssignWizardProps {
  readonly title: string;
  readonly apps: readonly Design<AppBody>[];
  /** What opens now in a place, for the review. */
  readonly now: (app: string) => PageAssignmentBody | undefined;
  readonly pageName: string;
  readonly pageLabel: (name: string) => string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSave: (list: readonly PageAssignment[]) => void;
}

const STEPS = { apps: 'Select Apps', form: 'Select Form Factor', review: 'Review Assignment' } as const;
type Step = keyof typeof STEPS;

/** Pick apps, the form factor, then look over what changes. */
export function AssignWizard({ title, apps, now, pageName, pageLabel, busy, error, onClose, onSave }: AssignWizardProps) {
  const steps: readonly Step[] = ['apps', 'form', 'review'];
  const [step, setStep] = useState<Step>('apps');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const at = steps.indexOf(step);
  const toggle = (list: readonly string[], item: string): readonly string[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const ready = step === 'apps' ? chosen.length > 0 : true;
  const list: readonly PageAssignment[] = chosen.map((app) => ({ app, role: null }));
  const labelOf = (app: string): string => apps.find((a) => a.name === app)?.label ?? app;
  return (
    <Modal title={title} size="medium" onClose={onClose} footerStart={at > 0 ? <Button onClick={() => setStep(steps[at - 1]!)}>Back</Button> : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button>{step === 'review' ? <Button variant="brand" disabled={busy} onClick={() => onSave(list)}>Save</Button> : <Button variant="brand" disabled={!ready} onClick={() => setStep(steps[at + 1]!)}>Next</Button>}</>}>
      <div className="lb-steps">
      <ProgressIndicator steps={steps.map((id) => ({ id, label: STEPS[id] }))} current={step} />
      <h3 className="lb-heading">{STEPS[step]}</h3>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {step === 'apps' ? <><p>Select the apps that show this page.</p>{apps.map((a) => <Checkbox key={a.name} label={a.label} helpText={a.body.description ?? undefined} checked={chosen.includes(a.name)} onChange={() => setChosen(toggle(chosen, a.name))} />)}</> : null}
      {step === 'form' ? <div className="lb-device"><Icon name="utility:desktop" size="small" /><span>Desktop. Sales Suite shows its pages on computers only.</span></div> : null}
      {step === 'review' ? (
        <table className="lb-table">
          <thead><tr><th scope="col">App</th><th scope="col">Form Factor</th><th scope="col">Current Page</th><th scope="col">New Page</th></tr></thead>
          <tbody>
            {list.map(({ app }) => {
              const old = now(app!);
              return <tr key={app}><th scope="row">{labelOf(app!)}</th><td>Desktop</td><td>{old ? pageLabel(old.page) : 'Default page'}</td><td>{pageLabel(pageName)}</td></tr>;
            })}
          </tbody>
        </table>
      ) : null}
      </div>
    </Modal>
  );
}
