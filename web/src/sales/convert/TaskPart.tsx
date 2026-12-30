import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { Checkbox, Combobox, DatePicker, Input, Textarea, TimePicker } from '../../ui';
import { fieldNamed } from '../api/context';
import { labelOf } from '../fields/kinds';
import type { TaskForm } from './form';

export interface TaskPartProps { readonly describe: DescribeView; readonly task: TaskForm; readonly onChange: (task: TaskForm) => void; readonly reminderError?: string }

export function TaskPart({ describe, task, onChange, reminderError }: TaskPartProps) {
  const set = (change: Partial<TaskForm>): void => onChange({ ...task, ...change });
  const choices = (field: string) => (fieldNamed(describe, field)?.picklist ?? []).filter((p) => p.active !== false).map((p) => ({ value: p.value, label: p.label }));
  return (
    <>
      <section className="dl-convert-part" aria-label="Task Information">
        <h3>Task Information</h3>
        <div className="dl-pair"><Input label={labelOf(describe, 'Subject')} value={task.subject} maxLength={255} onChange={(subject) => set({ subject })} hint="A task is made only when it has a subject." /><DatePicker label={labelOf(describe, 'ActivityDate')} value={task.due} onChange={(due) => set({ due })} /></div>
        <Textarea label={labelOf(describe, 'Description')} rows={3} value={task.comments} onChange={(comments) => set({ comments })} />
      </section>
      <section className="dl-convert-part" aria-label="Additional Information">
        <h3>Additional Information</h3>
        <div className="dl-pair"><Combobox label={labelOf(describe, 'Status')} required options={choices('Status')} value={task.status} onChange={(status) => set({ status: status ?? task.status })} /><Combobox label={labelOf(describe, 'Priority')} required options={choices('Priority')} value={task.priority} onChange={(priority) => set({ priority: priority ?? task.priority })} /></div>
        <Checkbox label="Reminder" checked={task.reminder} onChange={(reminder) => set({ reminder })} />
        {task.reminder && <div className="dl-pair"><DatePicker label="Reminder Date" value={task.remindDay} error={reminderError} onChange={(remindDay) => set({ remindDay })} /><TimePicker label="Reminder Time" step={30} value={task.remindTime} onChange={(remindTime) => set({ remindTime })} /></div>}
      </section>
    </>
  );
}
