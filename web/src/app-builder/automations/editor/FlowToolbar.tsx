import { Badge, BuilderToolbar, Button, ButtonGroup, ButtonIcon, MenuButton } from '../../../ui';
import type { Design } from '../../engine';
import { useMoment } from '../../frame/context';
import { flowType, START } from '../model/body';
import type { FlowAction, FlowState } from '../model/state';

export interface FlowToolbarProps {
  readonly state: FlowState;
  readonly dispatch: (action: FlowAction) => void;
  readonly design: Design | null;
  /** The version on the canvas; null before the first save. */
  readonly shown: number | null;
  readonly dirty: boolean;
  readonly busy: boolean;
  readonly errors: number;
  readonly warnings: number;
  readonly onCut: () => void;
  readonly onProblems: () => void;
  readonly onProperties: () => void;
  readonly onRun: () => void;
  readonly onDebug: () => void;
  readonly onSave: () => void;
  readonly onSaveAs: (how: 'version' | 'flow') => void;
  readonly onActivate: (version: number | null) => void;
}

/** Active: people get this version. Draft: never saved, or newer than the version that runs. */
export const statusOf = (design: Design | null, shown: number | null): 'Active' | 'Inactive' | 'Draft' =>
  (design === null || shown === null ? 'Draft' : design.activeVersion === shown ? 'Active' : design.activeVersion !== null && shown > design.activeVersion ? 'Draft' : 'Inactive');

export function FlowToolbar({ state, dispatch, design, shown, dirty, busy, errors, warnings, onCut, onProblems, onProperties, onRun, onDebug, onSave, onSaveAs, onActivate }: FlowToolbarProps) {
  const moment = useMoment();
  const status = statusOf(design, shown);
  const active = status === 'Active';
  const readOnly = state.readOnly !== null;
  const names = state.selected.filter((n) => n !== START);
  const type = flowType(state.now.body);
  const starts = type === 'screen' || type === 'autolaunched';
  return (
    <BuilderToolbar
      start={<>
        <ButtonGroup label="Undo and redo">
          <ButtonIcon icon="utility:undo" label="Undo" variant="border-filled" disabled={readOnly || state.past.length === 0} onClick={() => dispatch({ type: 'undo' })} />
          <ButtonIcon icon="utility:redo" label="Redo" variant="border-filled" disabled={readOnly || state.future.length === 0} onClick={() => dispatch({ type: 'redo' })} />
        </ButtonGroup>
        <ButtonIcon icon="utility:cut" label="Cut" variant="border-filled" disabled={readOnly || names.length === 0} onClick={onCut} />
        <ButtonIcon icon="utility:copy" label="Copy" variant="border-filled" disabled={names.length === 0} onClick={() => dispatch({ type: 'copy', names })} />
        <ButtonIcon icon="utility:settings" label="View Properties" variant="border-filled" onClick={onProperties} />
        <Button icon={errors ? 'utility:error' : warnings ? 'utility:warning' : 'utility:success'} className={errors ? 'fb-problems-button fb-bad' : 'fb-problems-button'} onClick={onProblems} aria-label="Show errors panel">{errors + warnings ? String(errors + warnings) : ''}</Button>
      </>}
      center={<>
        <span className="lb-weak slds-truncate">{design ? `Last saved on ${moment(design.updatedAt)}` : 'Not saved yet'}</span>
        <Badge tone={active ? 'success' : 'default'}>{status}</Badge>
      </>}
      end={<>
        <ButtonGroup label="Run and debug">
          <Button disabled={!starts || dirty || design === null} title={!starts ? 'This automation starts by itself. Use Debug to try it.' : dirty ? 'Save your changes first.' : undefined} onClick={onRun}>Run</Button>
          <Button onClick={onDebug}>Debug</Button>
        </ButtonGroup>
        {design ? (
          <span className="slds-button-group">
            <Button disabled={readOnly || busy} onClick={() => onSaveAs('version')}>Save As New Version</Button>
            <MenuButton icon="utility:down" label="More ways to save" variant="border-filled" items={[{ id: 'flow', label: 'Save As New Automation', onSelect: () => onSaveAs('flow') }]} />
          </span>
        ) : null}
        <Button disabled={readOnly || busy || !dirty || active} onClick={onSave}>Save</Button>
        {design && active ? <Button variant="text-destructive" disabled={readOnly || busy} onClick={() => onActivate(null)}>Deactivate</Button>
          : <Button variant="brand" disabled={readOnly || busy || dirty || design === null || errors > 0} title={errors ? 'Fix the errors first.' : dirty ? 'Save your changes first.' : undefined} onClick={() => onActivate(shown)}>Activate</Button>}
      </>}
    />
  );
}
