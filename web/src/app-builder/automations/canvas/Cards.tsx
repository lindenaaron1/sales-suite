import type { MouseEvent } from 'react';
import { cx, formatDate, formatTime, Icon, MenuButton, type MenuEntry } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import { beforeSave, flowType, FLOW_TYPES, isObject, labelOf, nameOf, objects, START, startOf, text, type Element } from '../model/body';
import { iconOf, kindLabel, toolOf, triggerWords } from '../model/kinds';
import { lockOf } from '../model/locks';
import { canFail } from '../model/slots';
import { CARD, START_WIDTH } from './layout';

export interface CardActions {
  readonly onSelect: (name: string, more: boolean) => void;
  readonly onOpen: (name: string) => void;
  readonly onCopy: (name: string) => void;
  readonly onDelete: (name: string) => void;
  readonly onFault: (name: string, on: boolean) => void;
}

interface ElementCardProps extends CardActions {
  readonly element: Element;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
  /** What the errors panel says about it. */
  readonly problem: 'error' | 'warning' | null;
  readonly openFault: boolean;
}
const more = (e: MouseEvent): boolean => e.shiftKey || e.ctrlKey || e.metaKey;

export function ElementCard({ element: { kind, node }, x, y, selected, problem, openFault, onSelect, onOpen, onCopy, onDelete, onFault }: ElementCardProps) {
  const { state } = useEditor();
  const name = nameOf(node);
  const word = kindLabel(kind, node);
  const lock = lockOf(state.locks, kind, name);
  const fault = isObject(node['faultConnector']) || openFault;
  const can = state.readOnly === null;
  const menu: MenuEntry[] = [
    { id: 'edit', label: can ? 'Edit Element' : 'View Element', onSelect: () => onOpen(name) },
    ...(can ? [{ id: 'cut', label: 'Cut Element', onSelect: () => { onCopy(name); onDelete(name); } }] : []),
    { id: 'copy', label: 'Copy Element', onSelect: () => onCopy(name) },
    ...(can ? [{ id: 'delete', label: 'Delete Element', onSelect: () => onDelete(name) }] : []),
    ...(can && canFail(kind) ? [{ id: 'fault', label: fault ? 'Remove Fault Path' : 'Add Fault Path', onSelect: () => onFault(name, !fault) }] : []),
  ];
  return (
    <div className={cx('fb-card', selected && 'fb-card_on', problem && `fb-card_${problem}`)} style={{ left: x - CARD.width / 2, top: y, width: CARD.width, height: CARD.height }} data-element={name}>
      <button type="button" className="fb-card-main" aria-pressed={selected} aria-label={`${labelOf(node)}, ${word}`} onClick={(e) => { e.stopPropagation(); onSelect(name, more(e)); }} onDoubleClick={() => onOpen(name)}>
        <Icon {...iconOf(toolOf(kind, node))} size="medium" />
        <span className="fb-card-text"><strong className="slds-truncate" title={labelOf(node)}>{labelOf(node)}</strong><span className="lb-weak">{word}</span></span>
      </button>
      {problem ? <span className="fb-card-problem"><Icon name={problem === 'error' ? 'utility:error' : 'utility:warning'} size="xx-small" title={problem === 'error' ? 'This element has errors' : 'This element has warnings'} /></span> : null}
      {lock ? <span className="fb-card-lock"><Icon name="utility:lock" size="xx-small" title={lock} /></span> : null}
      <MenuButton icon="utility:threedots_vertical" label={`Actions for ${labelOf(node)}`} variant="bare" size="small" className="fb-card-menu" items={menu} />
    </div>
  );
}

/** The lines under "Start", which also give the card its height. */
export function startLines(body: JsonObject, objectLabel: (object: string) => string): readonly { readonly label: string; readonly value: string }[] {
  const start = startOf(body);
  const type = flowType(body);
  const object = text(start['object']);
  if (type === 'record') {
    const count = objects(start['filters']).length;
    const paths = objects(start['scheduledPaths']).length;
    return [
      { label: 'Object', value: object ? objectLabel(object) : 'Not chosen' }, { label: 'Trigger', value: triggerWords(body) },
      { label: 'Conditions', value: text(start['filterFormula']) ? 'Formula' : count ? String(count) : 'None' },
      ...(start['recordTriggerType'] === 'Delete' ? [] : [{ label: 'Optimize for', value: beforeSave(body) ? 'Fast Field Updates' : 'Actions and Related Records' }]),
      ...(paths ? [{ label: 'Scheduled Paths', value: String(paths) }] : []),
    ];
  }
  if (type !== 'scheduled') return [];
  const schedule = isObject(start['schedule']) ? start['schedule'] : {};
  const when = `${formatDate(text(schedule['startDate']).slice(0, 10))} ${formatTime(text(schedule['startTime']))}`.trim();
  return [{ label: 'Starts', value: when || 'Not set' }, { label: 'Frequency', value: text(schedule['frequency']) || 'Not set' }, ...(object ? [{ label: 'Object', value: objectLabel(object) }] : [])];
}
export const startHeight = (lines: number): number => 64 + (lines ? lines * 22 + 12 : 0);

interface StartCardProps extends Pick<CardActions, 'onSelect'> { readonly x: number; readonly y: number; readonly selected: boolean; readonly problem: ElementCardProps['problem']; readonly lines: ReturnType<typeof startLines> }
export function StartCard({ x, y, selected, problem, lines, onSelect }: StartCardProps) {
  const { body, state } = useEditor();
  const lock = lockOf(state.locks, 'start', '');
  return (
    <div className={cx('fb-card fb-start', selected && 'fb-card_on', problem && `fb-card_${problem}`)} style={{ left: x - START_WIDTH / 2, top: y, width: START_WIDTH, height: startHeight(lines.length) }} data-element={START}>
      <button type="button" className="fb-card-main" aria-pressed={selected} aria-label={`Start, ${FLOW_TYPES[flowType(body)]}`} onClick={(e) => { e.stopPropagation(); onSelect(START, false); }}>
        <span className="fb-start-icon"><Icon name="utility:play" size="x-small" /></span>
        <span className="fb-card-text"><strong>Start</strong><span className="lb-weak">{FLOW_TYPES[flowType(body)]}</span></span>
      </button>
      {lines.length ? <dl className="fb-start-lines" onClick={(e) => { e.stopPropagation(); onSelect(START, false); }}>{lines.map((l) => <div key={l.label}><dt>{l.label}:</dt><dd className="slds-truncate">{l.value}</dd></div>)}</dl> : null}
      {problem ? <span className="fb-card-problem"><Icon name={problem === 'error' ? 'utility:error' : 'utility:warning'} size="xx-small" title="The Start element has a problem" /></span> : null}
      {lock ? <span className="fb-card-lock"><Icon name="utility:lock" size="xx-small" title={lock} /></span> : null}
    </div>
  );
}
