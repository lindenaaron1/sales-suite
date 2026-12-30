import { useState } from 'react';
import { Button, CheckboxToggle, Combobox, InlineAlert, Modal, useToast } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { pathTo } from '../../frame/routes';
import { Go } from '../../objects/shared';
import { useDataApi, type ExportSchedule } from '../api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, i) => ({ value: String(i), label }));

export const scheduleWords = ({ on, weekday }: ExportSchedule): string => (on ? `Every ${DAYS[weekday]?.label ?? 'week'}` : 'Off');

export interface ScheduleWindowProps {
  readonly saved: ExportSchedule;
  readonly onSaved: (schedule: ExportSchedule) => void;
  readonly onClose: () => void;
}

/** "Schedule Export": whether the export of all data runs by itself, and on which day of the week. */
export function ScheduleWindow({ saved, onSaved, onClose }: ScheduleWindowProps) {
  const api = useDataApi();
  const toast = useToast();
  const [draft, setDraft] = useState(saved);
  const { busy, error, run } = useRequest();
  const same = draft.on === saved.on && draft.weekday === saved.weekday;
  const save = (): void => void run(async () => {
    onSaved(await api.saveExportSchedule(draft));
    toast({ variant: 'success', title: 'The export schedule was saved.' });
    onClose();
  });
  return (
    <Modal title="Schedule Export" size="small" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || same} onClick={save}>Save</Button></>}>
      <div className="dt-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <CheckboxToggle label="Export all data every week" checked={draft.on} onChange={(on) => setDraft({ ...draft, on })} />
        <Combobox label="Day" required disabled={!draft.on} options={DAYS} value={String(draft.weekday)} onChange={(day) => { if (day !== null) setDraft({ ...draft, weekday: Number(day) }); }} />
        <p className="dt-weak">It runs on that day, or as soon as Sales Suite is open again. An export that fails is tried again the next day. Every change is kept in <Go to={pathTo('history')}>History</Go>.</p>
      </div>
    </Modal>
  );
}
