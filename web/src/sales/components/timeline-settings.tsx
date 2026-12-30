import { useState } from 'react';
import type { ComponentInstance } from '../../../../packages/platform/src/contracts.js';
import { textOf, TIMELINE_RANGES, type TimelineRange } from '../../../../packages/platform/src/page-engine/index.js';
import { Button, Checkbox, Modal, RadioGroup } from '../../ui';
import { kept, keep } from '../ui/kept';

type Kind = 'email' | 'event' | 'list' | 'call' | 'task' | 'video' | 'voice' | 'web';
export interface TimelineChoice {
  readonly range: TimelineRange;
  readonly mine: boolean;
  /** Empty for all types. */
  readonly types: readonly Kind[];
  readonly newest: boolean;
}
/** What the timeline of this Activities component starts with. */
export const usualTimeline = (component: ComponentInstance): TimelineChoice => ({
  range: TIMELINE_RANGES.find(([r]) => r === textOf(component, 'timelineRange'))?.[0] ?? 'months2', mine: textOf(component, 'timelineOwner') === 'mine', types: [], newest: textOf(component, 'timelineOrder') === 'newest',
});


const TYPES = [
  ['email', 'Email'], ['event', 'Events'], ['list', 'List email'], ['call', 'Logged calls'], ['task', 'Tasks'], ['video', 'Video Calls'], ['voice', 'Voice Calls'], ['web', 'Web'],
] as const;
/** The other types stay in the list, but nothing here makes them. */
const FOUND: ReadonlySet<Kind> = new Set<Kind>(['email', 'event', 'call', 'task']);
/** Only types are chosen that no activity here has. */
export const showsNothing = (c: TimelineChoice): boolean => c.types.length > 0 && !c.types.some((t) => FOUND.has(t));

export const filterWords = (c: TimelineChoice): string => [c.range, c.mine && 'mine', ...c.types.filter((t) => FOUND.has(t)), c.newest && 'newest'].filter(Boolean).join(',');
/** "Within 2 months • All activities • All types" */
export const filterText = (c: TimelineChoice): string => [
  TIMELINE_RANGES.find(([r]) => r === c.range)![1], c.mine ? 'My activities' : 'All activities', c.types.length ? TYPES.filter(([t]) => c.types.includes(t)).map(([, label]) => label).join(', ') : 'All types',
].join(' • ');

const KEY = 'timeline';
export const keptTimeline = (user: string, usual: TimelineChoice): TimelineChoice => ({ ...usual, ...kept<Partial<TimelineChoice>>(user, KEY) });
export const keepTimeline = (user: string, choice: TimelineChoice): void => keep(user, KEY, choice);

export function TimelineSettings({ value, usual, onApply, onClose }: { readonly value: TimelineChoice; readonly usual: TimelineChoice; readonly onApply: (choice: TimelineChoice, keep: boolean) => void; readonly onClose: () => void }) {
  const [choice, setChoice] = useState(value);
  const set = (part: Partial<TimelineChoice>): void => setChoice({ ...choice, ...part });
  return (
    <Modal title="Timeline Settings" onClose={onClose} footerStart={<Button onClick={() => setChoice(usual)}>Restore Defaults</Button>}
      footer={<><Button onClick={() => onApply(choice, false)}>Apply</Button><Button variant="brand" onClick={() => onApply(choice, true)}>Apply &amp; Save</Button></>}>
      <div className="dl-timeline-settings">
        <RadioGroup label="Date Range" value={choice.range} onChange={(range) => set({ range: range as TimelineChoice['range'] })} options={TIMELINE_RANGES.map(([v, label]) => ({ value: v, label }))} />
        <RadioGroup label="Activities to Show" value={choice.mine ? 'mine' : 'all'} onChange={(v) => set({ mine: v === 'mine' })} options={[{ value: 'all', label: 'All activities' }, { value: 'mine', label: 'My activities' }]} />
        <fieldset className="slds-form-element">
          <legend className="slds-form-element__legend slds-form-element__label">Activity Type</legend>
          <Checkbox label="All types" checked={!choice.types.length} onChange={(on) => set({ types: on ? [] : TYPES.map(([t]) => t) })} />
          {TYPES.map(([type, label]) => (
            <Checkbox key={type} label={label} checked={!choice.types.length || choice.types.includes(type)} onChange={(on) => {
              const now = choice.types.length ? choice.types : TYPES.map(([t]) => t);
              const next = on ? [...now, type] : now.filter((t) => t !== type);
              set({ types: next.length === TYPES.length ? [] : next });
            }} />
          ))}
        </fieldset>
        <RadioGroup label="Sort Upcoming &amp; Overdue Activities" value={choice.newest ? 'newest' : 'oldest'} onChange={(v) => set({ newest: v === 'newest' })} options={[{ value: 'oldest', label: 'Oldest dates first' }, { value: 'newest', label: 'Newest dates first' }]} />
      </div>
    </Modal>
  );
}
