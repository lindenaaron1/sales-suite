import { useState } from 'react';
import { Button, Modal } from '../../ui';
import type { ImportView } from './api';
import { useAskToClose } from '../frame/leave';
import { ImportsTable } from './import/ImportList';
import { ImportRun } from './import/RunView';
import { ImportWizard } from './import/Wizard';
import './data.css';

export { ExportWindow, type ExportWindowProps } from './export/ExportWindow';

export interface ImportWindowProps {
  /** The object of the list. The person can still choose another one. */
  readonly object: string;
  readonly onClose: () => void;
}

/**
 * The "Import" button of a list page: the wizard and then the import itself, over the page it was opened from. "Earlier
 * Imports" is the way back to a results file and to Undo.
 */
export function ImportWindow({ object, onClose }: ImportWindowProps) {
  const [started, setStarted] = useState<string | null>(null);
  const [from, setFrom] = useState<ImportView | null>(null);
  const [listed, setListed] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Once it runs, the import goes on without the window.
  const { close } = useAskToClose(dirty && !started, onClose);
  const another = <Button onClick={() => { setFrom(null); setStarted(null); setListed(false); }}>Import Another File</Button>;
  if (listed && !started) return (
    <Modal title="Earlier Imports" size="large" flush onClose={onClose} footer={<>{another}<Button variant="brand" onClick={onClose}>Close</Button></>}>
      <ImportsTable onOpen={setStarted} />
    </Modal>
  );
  return (
    <Modal title="Import your Data" size="large" flush onClose={close} footer={started ? <Button variant="brand" onClick={onClose}>Close</Button> : undefined}>
      {started ? (
        <ImportRun id={started} onOpen={(view) => { setFrom(view); setStarted(null); setListed(false); }} actions={another} />
      ) : (
        <>
          {from ? null : <div className="dt-earlier"><Button variant="base" onClick={() => setListed(true)}>Earlier Imports</Button></div>}
          <ImportWizard from={from} object={object} onDirty={setDirty} onCancel={close} onStarted={(view) => setStarted(view.id)} />
        </>
      )}
    </Modal>
  );
}
