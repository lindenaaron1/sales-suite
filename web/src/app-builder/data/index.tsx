import { useState } from 'react';
import { Button, Card, Illustration } from '../../ui';
import { usePersonName } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { useGo, useUnsaved } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { Go, useGoSaved } from '../objects/shared';
import type { ImportView } from './api';
import { ExportPage } from './export/ExportPage';
import { ImportListPage } from './import/ImportList';
import { ImportRun } from './import/RunView';
import { ImportWizard } from './import/Wizard';
import './data.css';

/** `rest`: nothing, `['import']`, `['import', id]`, or `['export']`. */
export default function Data({ rest: [page, id] }: SectionProps) {
  switch (page) {
    case undefined: return <ImportListPage />;
    case 'import': return id ? <OneImport key={id} id={id} /> : <WizardPage />;
    case 'export': return <ExportPage />;
    default: return <Frame section="data"><Card><Illustration picture="none" title="There is no such page.">Choose Data at the left.</Illustration></Card></Frame>;
  }
}

const Back = () => <p className="dt-back"><Go to={pathTo('data')}>« Back to Data</Go></p>;

function WizardPage({ from = null, onResumed }: { readonly from?: ImportView | null; readonly onResumed?: () => void }) {
  const go = useGo();
  const goSaved = useGoSaved();
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  // An import opened at its own address starts there; going to the address it is at would do nothing.
  const started = (view: ImportView): void => (view.id === from?.id && onResumed ? onResumed() : goSaved(pathTo('data', 'import', view.id)));
  return (
    <Frame section="data">
      <Back />
      <Card flush className="dt-card"><ImportWizard from={from} onDirty={setDirty} onCancel={() => go(pathTo('data'))} onStarted={started} /></Card>
    </Frame>
  );
}

function OneImport({ id }: { readonly id: string }) {
  const go = useGo();
  const person = usePersonName();
  const [open, setOpen] = useState<ImportView | null>(null);
  if (open) return <WizardPage from={open} onResumed={() => setOpen(null)} />;
  return (
    <Frame section="data">
      <Back />
      <Card flush className="dt-card">
        <ImportRun id={id} personName={person} onOpen={setOpen} actions={<Button onClick={() => go(pathTo('data', 'import'))}>Import Another File</Button>} />
      </Card>
    </Frame>
  );
}
