import { useState } from 'react';
import type { SubscriptionAnswer, SubscriptionSchedule } from '../../../../../packages/platform/src/subscriptions-api';
import { useLoad } from '../../../sales/api/context';
import { Button, Checkbox, CheckboxGroup, Combobox, InlineAlert, Modal, RadioGroup, Spinner, useToast } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useMoment } from '../../frame/context';
import { useReportApi, type ReportItemKind } from '../api';
import { FREQUENCIES, HOURS, MONTH_DAYS, problemOf, startOf, subscribedWords, WEEKDAYS } from '../model/subscription';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface SubscribeWindowProps {
  readonly kind: ReportItemKind;
  readonly name: string;
  readonly onClose: () => void;
  /** After it was saved or ended. */
  readonly onDone?: () => void;
}
/** "Edit Subscription": when the numbers are written down as an e-mail. There is nobody else to choose. */
export function SubscribeWindow({ kind, name, onClose, onDone }: SubscribeWindowProps) {
  const api = useReportApi();
  const answer = useLoad(`subscription ${kind} ${name}`, () => api.subscription(kind, name));
  if (answer.data) return <Form kind={kind} name={name} answer={answer.data} onClose={onClose} onDone={onDone} />;
  return <Modal title="Edit Subscription" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>{answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : <div className="rp-wait"><Spinner /></div>}</Modal>;
}

function Form({ kind, name, answer, onClose, onDone }: SubscribeWindowProps & { readonly answer: SubscriptionAnswer }) {
  const api = useReportApi();
  const toast = useToast();
  const moment = useMoment();
  const { busy, error, run } = useRequest();
  const { subscription: before, address, waits } = answer;
  const [schedule, setSchedule] = useState<SubscriptionSchedule>(() => startOf(before));
  const [tried, setTried] = useState(false);
  const change = (part: Partial<SubscriptionSchedule>): void => setSchedule((s) => ({ ...s, ...part }));
  const problem = problemOf(schedule);
  const close = (title: string): void => { toast({ variant: 'success', title }); onDone?.(); onClose(); };
  const save = (): void => {
    setTried(true);
    if (problem) return;
    void run(async () => {
      const { subscription } = await api.subscribe(kind, name, schedule);
      close(subscribedWords(schedule.email, moment(subscription!.nextAt)));
    });
  };
  const end = (): void => void run(async () => {
    await api.unsubscribe(kind, name);
    close('You are not subscribed any more.');
  });
  const one = kind === 'report' ? 'report' : 'dashboard';
  const { close: cancel } = useAskToClose(useDiffers(schedule), onClose);
  return (
    <Modal title="Edit Subscription" tagline={kind === 'report' ? 'Choose when the results of this report are written down as an e-mail.' : 'Choose when the dashboard is refreshed, and whether its results are written down as an e-mail.'} onClose={cancel}
      footerStart={before ? <Button variant="text-destructive" disabled={busy} onClick={end}>Unsubscribe</Button> : undefined}
      footer={<><Button onClick={cancel}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {waits && schedule.email ? <InlineAlert variant="warning">{waits}</InlineAlert> : null}
        {before?.lastProblem ? <InlineAlert variant="warning">Nothing was written down {moment(before.lastAt!)}. {before.lastProblem}</InlineAlert> : null}
        <h3 className="rp-side-title">Settings</h3>
        <RadioGroup label="Frequency" look="button" options={FREQUENCIES} value={schedule.frequency} onChange={(frequency) => change({ frequency })} />
        {schedule.frequency === 'weekly' ? <CheckboxGroup label="Days" look="button" options={WEEKDAYS} value={schedule.weekdays.map(String)} error={tried ? problem : null} onChange={(days) => change({ weekdays: days.map(Number) })} /> : null}
        {schedule.frequency === 'monthly' ? <Combobox label="Day" options={MONTH_DAYS} value={String(schedule.monthDay)} hint={schedule.monthDay > 28 ? 'In a shorter month it is the last day.' : undefined} onChange={(day) => change({ monthDay: Number(day) })} /> : null}
        <Combobox label="Time" options={HOURS} value={String(schedule.hour)} onChange={(hour) => change({ hour: Number(hour) })} />
        <h3 className="rp-side-title">Recipients</h3>
        {kind === 'dashboard' ? <Checkbox label="Write the new results down as an e-mail when the dashboard is refreshed." helpText="Without the tick the dashboard is refreshed at these times and no e-mail is written." checked={schedule.email} onChange={(email) => change({ email })} /> : null}
        {schedule.email ? <p>The e-mail is written to: <b>Me</b>{address ? <span className="rp-weak"> ({address})</span> : null}</p> : <p className="rp-weak">The {one} is refreshed without an e-mail.</p>}
      </div>
    </Modal>
  );
}
