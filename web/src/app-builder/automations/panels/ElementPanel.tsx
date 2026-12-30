import type { ComponentType } from 'react';
import { Button, Icon, InlineAlert, Panel, PanelResizer, Textarea } from '../../../ui';
import { useEditor, useNodeEdit, type NodeEdit } from '../editor/context';
import { findElement, isObject, put, START, text, type Element } from '../model/body';
import { removeFaultPath } from '../model/edit';
import { iconOf, kindLabel, toolOf } from '../model/kinds';
import { lockOf } from '../model/locks';
import { canFail } from '../model/slots';
import { ScreenSummary } from '../screens/ScreenEditor';
import { CollectionPanel } from './Collection';
import { AssignmentPanel, DecisionPanel, LoopPanel } from './Logic';
import { NameInput } from './Names';
import { ActionPanel, CustomErrorPanel, SubflowPanel, TransformPanel } from './Outside';
import { CreateRecordsPanel, DeleteRecordsPanel, GetRecordsPanel, UpdateRecordsPanel } from './Records';
import { StartPanel } from './StartPanel';
import { WaitPanel } from './Wait';

const PANELS: Readonly<Record<string, ComponentType<NodeEdit>>> = {
  assignments: AssignmentPanel, decisions: DecisionPanel, loops: LoopPanel, collectionProcessors: CollectionPanel, transforms: TransformPanel, waits: WaitPanel, customErrors: CustomErrorPanel,
  recordLookups: GetRecordsPanel, recordCreates: CreateRecordsPanel, recordUpdates: UpdateRecordsPanel, recordDeletes: DeleteRecordsPanel, actionCalls: ActionPanel, subflows: SubflowPanel,
};

export interface ElementPanelProps {
  readonly name: string;
  readonly width: number;
  readonly onResize: (width: number) => void;
  readonly onClose: () => void;
  readonly onDelete: (name: string) => void;
  readonly onOpenScreen: (name: string) => void;
}
/** The settings of the chosen element, at the right of the canvas. Each change is on the canvas at once and can be undone. */
export function ElementPanel({ name, width, onResize, onClose, onDelete, onOpenScreen }: ElementPanelProps) {
  const { body, state } = useEditor();
  const shell = { side: 'right' as const, width, onClose, resizer: <PanelResizer side="right" width={width} onResize={onResize} min={320} max={900} /> };
  if (name === START) {
    const lock = lockOf(state.locks, 'start', '');
    return <Panel {...shell} title="Configure Start" label="Configure Start">{lock ? <Lock reason={lock} /> : null}<StartPanel disabled={state.readOnly !== null || lock !== null} /></Panel>;
  }
  const element = findElement(body, name);
  if (!element) return null;
  const { kind, node } = element;
  const word = kindLabel(kind, node);
  return (
    <Panel {...shell} label={`${word}: ${text(node['label']) || name}`} title={<span className="fb-panel-title"><Icon {...iconOf(toolOf(kind, node))} size="small" />{state.readOnly !== null ? word : `Edit ${word}`}</span>}
      footer={state.readOnly !== null ? undefined : <div className="fb-panel-foot"><Button variant="text-destructive" onClick={() => onDelete(name)}>Delete Element</Button><Button variant="brand" onClick={onClose}>Done</Button></div>}>
      <Settings element={element} onOpenScreen={() => onOpenScreen(name)} />
    </Panel>
  );
}

const Lock = ({ reason }: { readonly reason: string }) => <p className="fb-lock"><Icon name="utility:lock" size="x-small" />{reason}</p>;

function Settings({ element: { kind, node }, onOpenScreen }: { readonly element: Element; readonly onOpenScreen: () => void }) {
  const { body, dispatch, state } = useEditor();
  const edit = useNodeEdit(kind, node);
  const { disabled, lock, change } = edit;
  const Part = PANELS[kind];
  const fault = isObject(node['faultConnector']);
  return (
    <>
      {lock ? <Lock reason={lock} /> : null}
      <section className="fb-part lb-form">
        <NameInput owner={node} disabled={disabled} onLabel={(label) => change({ ...node, label }, 'label')} />
        <Textarea label="Description" rows={2} disabled={disabled} value={text(node['description'])} onChange={(v) => change(put(node, 'description', v || undefined), 'description')} />
      </section>
      {Part ? <Part {...edit} /> : kind === 'screens' ? <ScreenSummary node={node} onOpen={onOpenScreen} /> : <section className="fb-part"><InlineAlert variant="info">Undoes every change to records this automation made since the last screen. It has no settings.</InlineAlert></section>}
      {canFail(kind) && !disabled ? (
        <section className="fb-part lb-form">
          <h3>Fault Path</h3>
          <p className="lb-weak">{fault ? 'When this element fails, the automation goes on along its fault path.' : 'When this element fails, the automation stops. With a fault path it goes on there.'}</p>
          <div>{fault || state.openFault === (node['name'] as string) ? <Button onClick={() => (fault ? dispatch({ type: 'edit', body: removeFaultPath(body, text(node['name'])) }) : dispatch({ type: 'openFault', name: null }))}>Remove Fault Path</Button> : <Button onClick={() => dispatch({ type: 'openFault', name: text(node['name']) })}>Add Fault Path</Button>}</div>
        </section>
      ) : null}
    </>
  );
}
