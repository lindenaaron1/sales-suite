import { useMemo, useState } from 'react';
import { useObject } from '../../../sales/api/context';
import { Modal } from '../../../ui';
import { createBuilderApi } from '../../api/client';
import { BuilderProvider, useCrm } from '../../frame/context';
import { useAskToClose } from '../../frame/leave';
import '../../styles/builder.css';
import { SaveError } from '../shared';
import { FieldWizard } from './Wizard';

export interface NewFieldWindowProps {
  readonly object: string;
  /** With its API name. */
  readonly onMade: (field: string) => void;
  readonly onClose: () => void;
}

/** The new-field wizard over another screen. It brings its own provider, because Sales's Import window has none of the Builder's. */
export function NewFieldWindow({ object, onMade, onClose }: NewFieldWindowProps) {
  const crm = useCrm();
  const api = useMemo(() => createBuilderApi(crm.send), [crm]);
  const def = useObject(object);
  const [dirty, setDirty] = useState(false);
  const { close, saved } = useAskToClose(dirty, onClose);
  if (!def) return null;
  return (
    <BuilderProvider api={api} crm={crm}>
      <FieldWizard object={def} onDirty={setDirty} onSaved={(field) => { saved(); onMade(field); }} onCancel={close}>{({ buttons, error, steps }) => (
        <Modal title={`New Custom Field: ${def.label}`} size="large" onClose={close} footer={buttons}><SaveError error={error} />{steps}</Modal>
      )}</FieldWizard>
    </BuilderProvider>
  );
}
