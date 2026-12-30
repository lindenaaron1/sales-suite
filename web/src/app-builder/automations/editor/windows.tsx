import { useState } from 'react';
import { Badge, Button, Input, InlineAlert, Modal, RadioGroup, Spinner, Textarea } from '../../../ui';
import { apiNameFrom, apiNameProblem } from '../../designs/names';
import { NameFields } from '../../designs/windows';
import type { Design, JsonObject } from '../../engine';
import { useApi, useLoad, useMoment, usePersonName } from '../../frame/context';
import { flowType, FLOW_TYPES, put, text } from '../model/body';
import { compareFlows } from '../model/compare';
import type { FlowDraft } from '../model/state';
import { useEditor } from './context';
import { statusOf } from './FlowToolbar';
import type { SaveAs } from './useFlowSave';
import { useAskToClose, useDiffers } from '../../frame/leave';

interface SaveAsWindowProps {
  readonly name: string;
  readonly draft: FlowDraft;
  /** `first`: the flow was never saved. */
  readonly start: 'first' | 'version' | 'flow';
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSave: (wanted: SaveAs) => void;
}
/** "Save the flow", "Save as": a new version of this flow, or a flow of its own. */
export function SaveAsWindow({ name, draft, start, busy, error, onClose, onSave }: SaveAsWindowProps) {
  const [how, setHow] = useState<SaveAs['how']>(start === 'version' ? 'version' : 'flow');
  const copy = `Copy of ${draft.label}`.slice(0, 80);
  const [own, setOwn] = useState(start === 'first' ? { label: draft.label, name: name || apiNameFrom(draft.label) } : { label: copy, name: apiNameFrom(copy) });
  const [label, setLabel] = useState(draft.label);
  const [description, setDescription] = useState(text(draft.body['description']));
  const [tried, setTried] = useState(false);
  const save = (): void => {
    setTried(true);
    const words = (how === 'version' ? label : own.label).trim();
    if (!words || (how === 'flow' && apiNameProblem(own.name))) return;
    onSave({ how, name: how === 'version' ? name : own.name, draft: { label: words, body: put({ ...draft.body, label: words }, 'description', description || undefined) } });
  };
  const { close } = useAskToClose(useDiffers(how, own, label, description), onClose);
  return (
    <Modal title={start === 'first' ? 'Save the automation' : 'Save as'} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {start === 'first' ? null : <RadioGroup label="Save as" look="button" value={how} onChange={setHow} options={[{ value: 'version', label: 'A New Version' }, { value: 'flow', label: 'A New Automation' }]} />}
        {how === 'version' ? <Input label="Automation Label" required value={label} maxLength={80} onChange={setLabel} error={tried && !label.trim() ? 'Complete this field.' : null} />
          : <NameFields labelLabel="Automation Label" nameLabel="Automation API Name" {...own} onChange={setOwn} showProblems={tried} />}
        <Textarea label="Description" rows={3} value={description} onChange={setDescription} />
      </div>
    </Modal>
  );
}

const HOW_TO_RUN = 'As the program: with access to all records. Only the running person\'s own filters and conditions in the automation limit it.';

/** The gear: "Automation Properties". */
export function PropertiesWindow({ design, onClose }: { readonly design: Design | null; readonly onClose: () => void }) {
  const { state, body, dispatch, name } = useEditor();
  const [label, setLabel] = useState(state.now.label);
  const [description, setDescription] = useState(text(body['description']));
  const [interview, setInterview] = useState(text(body['interviewLabel']));
  const wasOrder = typeof body['triggerOrder'] === 'number' ? body['triggerOrder'] : null;
  const [order, setOrder] = useState(wasOrder);
  const [orderProblem, setOrderProblem] = useState<string | null>(null);
  const disabled = state.readOnly !== null;
  const done = (): void => {
    if (!label.trim() || orderProblem) return;
    const named = put(put(body, 'description', description || undefined), 'interviewLabel', interview || undefined);
    const next = order === wasOrder ? named : put(named, 'triggerOrder', order ?? undefined);
    if (!disabled) dispatch({ type: 'edit', label: label.trim(), body: label.trim() === state.now.label ? next : { ...next, label: label.trim() } });
    onClose();
  };
  const fact = (term: string, value: string) => <div><dt>{term}</dt><dd>{value}</dd></div>;
  const { close } = useAskToClose(useDiffers(label, description, interview, order), onClose);
  return (
    <Modal title="Automation Properties" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={done}>Done</Button></>}>
      <div className="lb-form">
        <Input label="Automation Label" required maxLength={80} disabled={disabled} value={label} onChange={setLabel} error={label.trim() ? null : 'Complete this field.'} />
        <Textarea label="Description" rows={4} disabled={disabled} value={description} onChange={setDescription} />
        <Input label="Interview Label" disabled={disabled} value={interview} onChange={setInterview} helpText="The name of one run, with the time it started." />
        {flowType(body) === 'record' ? (
          <Input label="Trigger Order" type="number" scale={0} min={1} max={2000} disabled={disabled} value={order} onChange={setOrder} onProblem={setOrderProblem}
            helpText="Which automation runs first when several start for the same object, at the same moment. Numbers 1 to 1,000 run first, then the automations without a number, then 1,001 to 2,000." />
        ) : null}
        <dl className="fb-facts">
          {fact('Automation API Name', name || 'Given at the first save')}{fact('Version Number', design ? String(design.version) : 'Not saved yet')}{fact('Type', FLOW_TYPES[flowType(body)])}{fact('How to Run the Automation', HOW_TO_RUN)}
          {typeof body['apiVersion'] === 'number' ? fact('API Version for Running the Automation', String(body['apiVersion'])) : null}
        </dl>
      </div>
    </Modal>
  );
}

interface VersionsProps {
  readonly design: Design;
  /** The version on the canvas. */
  readonly shown: number;
  readonly newest: number;
  readonly onClose: () => void;
  readonly onOpen: (version: number) => void;
  readonly onCompare: (version: number) => void;
}
export function FlowVersions({ design, shown, newest, onClose, onOpen, onCompare }: VersionsProps) {
  const api = useApi();
  const moment = useMoment();
  const person = usePersonName();
  const versions = useLoad(`versions flow ${design.name} ${newest}`, () => api.versions(design));
  const rows = [...(versions.data ?? [])].sort((a, b) => b.version - a.version);
  return (
    <Modal title={`Versions of ${design.label}`} size="medium" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Close</Button>}>
      {versions.loading ? <Spinner size="small" /> : versions.error ? <InlineAlert variant="error">{versions.error}</InlineAlert> : (
        <table className="lb-table">
          <thead><tr><th scope="col">Version</th><th scope="col">Label</th><th scope="col">Last Modified</th><th scope="col">Status</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
          <tbody>{rows.map((v) => (
            <tr key={v.version} className={v.version === shown ? 'lb-row-on' : undefined}>
              <th scope="row">Version {v.version}</th><td>{v.label}</td><td>{moment(v.savedAt)}, {person(v.savedBy)}</td><td><Badge tone={v.version === design.activeVersion ? 'success' : 'default'}>{statusOf(design, v.version)}</Badge></td>
              <td><div className="lb-table-actions"><Button variant="base" disabled={v.version === shown} aria-label={`Open version ${v.version}`} onClick={() => onOpen(v.version)}>Open</Button><Button variant="base" disabled={v.version === shown} aria-label={`Compare with version ${v.version}`} onClick={() => onCompare(v.version)}>Compare</Button></div></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Modal>
  );
}

interface CompareProps { readonly design: Design; readonly shown: FlowDraft; readonly shownWords: string; readonly version: number; readonly onClose: () => void; readonly onBack: () => void }
/** What is different between a saved version and what is on the canvas. */
export function CompareWindow({ design, shown, shownWords, version, onClose, onBack }: CompareProps) {
  const api = useApi();
  const other = useLoad(`flow ${design.name} ${version}`, () => api.design<JsonObject>({ kind: 'flow', name: design.name }, version));
  const changes = other.data ? compareFlows(other.data.body, shown.body) : [];
  return (
    <Modal title={`Compare version ${version} with ${shownWords}`} size="large" onClose={onClose} footerStart={<Button onClick={onBack}>All Versions</Button>} footer={<Button variant="brand" onClick={onClose}>Close</Button>}>
      {other.loading ? <Spinner size="small" /> : other.error ? <InlineAlert variant="error">{other.error}</InlineAlert> : changes.length === 0 ? <p>There is no difference.</p> : (
        <table className="lb-table">
          <thead><tr><th scope="col">What</th><th scope="col">Version {version}</th><th scope="col">{shownWords.charAt(0).toUpperCase() + shownWords.slice(1)}</th></tr></thead>
          <tbody>{changes.map((c) => <tr key={c.path}><th scope="row">{c.path}</th><td>{c.before ?? <span className="lb-weak">Not there</span>}</td><td>{c.after ?? <span className="lb-weak">Not there</span>}</td></tr>)}</tbody>
        </table>
      )}
    </Modal>
  );
}
