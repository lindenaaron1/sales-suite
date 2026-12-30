import { useState } from 'react';
import { Badge, Button, cx, Icon, InlineAlert, Modal, type Column } from '../../../ui';
import { DesignTable } from '../../designs/DesignTable';
import type { Design, JsonObject } from '../../engine';
import { Frame } from '../../frame/Frame';
import { useGo } from '../../frame/leave';
import { explorerPath } from '../explorer/paths';
import { flowType, FLOW_TYPES } from '../model/body';
import { NEW_FLOWS, type NewFlowType } from '../model/create';

type Flow = Design<JsonObject>;
export function AutomationList({ onNew }: { readonly onNew: () => void }) {
  const go = useGo();
  const text = (id: string, label: string, width: number, of: (f: Flow) => string): Column<Flow> => ({ id, label, width, sortable: true, noMenu: true, text: of, render: of });
  const status = (f: Flow): string => (f.activeVersion === null ? 'Inactive' : 'Active');
  return (
    <Frame section="automations">
      <DesignTable<JsonObject> kind="flow" title="Automations" over="App Builder" labelWidth={260} newLabel="New Automation" onNew={onNew} buttons={() => <Button onClick={() => go(explorerPath())}>Order of Automations</Button>}
        deletion={(f) => (f.activeVersion === null ? undefined : ({ onClose }) => (
          <Modal title="Delete Automation" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}>
            <InlineAlert variant="warning">"{f.label}" is active, so it can't be deleted. Open it, press Deactivate, and then delete it here.</InlineAlert>
          </Modal>
        ))}
        intro={<>Automations change records, create tasks and show screens by themselves. An automation runs once a version is active; every save keeps the versions before it.</>}
        columns={[
          text('type', 'Type', 170, (f) => FLOW_TYPES[flowType(f.body)]),
          { id: 'status', label: 'Status', width: 90, sortable: true, noMenu: true, text: status, render: (f) => <Badge tone={f.activeVersion === null ? 'default' : 'success'}>{status(f)}</Badge> },
          text('version', 'Version', 110, (f) => (f.activeVersion !== null && f.activeVersion !== f.version ? `${f.version} (${f.activeVersion} runs)` : String(f.version))),
        ]} />
    </Frame>
  );
}

export function NewAutomation({ onClose, onCreate }: { readonly onClose: () => void; readonly onCreate: (type: NewFlowType) => void }) {
  const [type, setType] = useState<NewFlowType>('screen');
  return (
    <Modal title="New Automation" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" onClick={() => onCreate(type)}>Create</Button></>}>
      <div className="fb-types" role="radiogroup" aria-label="Type of automation">
        {NEW_FLOWS.map((f) => (
          <label key={f.type} className={cx('fb-type', type === f.type && 'fb-type_on')}>
            <input type="radio" name="flow-type" value={f.type} checked={type === f.type} onChange={() => setType(f.type)} />
            <Icon name={f.icon} size="small" /><span><strong>{f.label}</strong><span className="lb-weak">{f.description}</span></span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
