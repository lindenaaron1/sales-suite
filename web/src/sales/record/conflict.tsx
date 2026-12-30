import { useCallback, useState } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { useTeamMode } from '../../team/store';
import { Button, formatDateTime, InlineAlert, Modal, RadioGroup, useArea } from '../../ui';
import { isConflict } from '../api/client';
import { fieldNamed, useCrm, useSession } from '../api/context';
import { sameValue } from '../fields/draft';
import { labelOf, typeOf } from '../fields/kinds';
import { wordsAt, wordsOf } from '../fields/words';
import { draftText } from '../lists/cells';
import { useStack } from '../ui/Stack';
import { saveUnlessChanged } from './unless-changed';

/** Each round somebody else can save again; after so many the refusal stands. */
const ROUNDS = 5;

/** The fields that both changed, each to another value. */
export const clashing = (before: RecordValues, wanted: RecordValues, now: RecordValues): readonly string[] =>
  Object.entries(wanted).flatMap(([field, value]) => (!sameValue(now[field], before[field]) && !sameValue(now[field], value) ? [field] : []));

/** What the person decided: which of their own values they let go. Null: back to the form. */
type Decision = { readonly letGo: readonly string[] } | null;

export interface Meeting<T> {
  readonly describe: DescribeView | null;
  readonly object: string;
  readonly id: string;
  /** The record as it was when the person opened it. */
  readonly before: Pick<RecordView, 'values' | 'display'>;
  readonly wanted: RecordValues;
  /** The words for lookups that were chosen here. */
  readonly names: Readonly<Record<string, string>>;
  readonly save: (values: RecordValues, lastModified: string | undefined) => Promise<T>;
}
/** `kept`: the person let the other's values stand everywhere, so nothing was left to save. Null: they went back to the form. */
export type Met<T> = { readonly saved: T } | { readonly kept: RecordView } | null;

/**
 * Saves a record that somebody else may have changed meanwhile. Different fields go together by themselves. Where both
 * changed the same one, the person sees both values and chooses. Null in a program for one person: there the form says
 * that the record was changed.
 */
export function useSaveTogether(): (<T>(meeting: Meeting<T>) => Promise<Met<T>>) | null {
  const crm = useCrm();
  const mode = useTeamMode();
  const onTop = useStack();
  const save = useCallback(async <T,>({ describe, object, id, before, wanted, names, save: send }: Meeting<T>): Promise<Met<T>> => {
    let values = wanted;
    let from = before;
    for (let round = 1; ; round += 1) {
      try {
        return { saved: await saveUnlessChanged(from.values, values, (at) => send(values, at), (fields) => crm.record(object, id, fields)) };
      } catch (error) {
        if (!isConflict(error) || round === ROUNDS || !onTop) throw error;
        const now = await crm.record(object, id);
        const both = clashing(from.values, values, now.values);
        if (both.length > 0) {
          const opened = from;
          const mine = values;
          const decision = await new Promise<Decision>((resolve) => {
            onTop((close) => <ConflictWindow {...{ describe, now, names }} fields={both} before={opened} wanted={mine} onDecide={(d) => { close(); resolve(d); }} />);
          });
          if (!decision) return null;
          values = Object.fromEntries(Object.entries(values).filter(([field]) => !decision.letGo.includes(field)));
          if (Object.keys(values).length === 0) return { kept: now };
        }
        from = now;
      }
    }
  }, [crm, onTop]);
  return mode === 'solo' || !onTop ? null : save;
}

interface ConflictWindowProps extends Pick<Meeting<unknown>, 'describe' | 'before' | 'wanted' | 'names'> {
  readonly now: RecordView;
  readonly fields: readonly string[];
  readonly onDecide: (decision: Decision) => void;
}
type Side = 'mine' | 'theirs';
const EMPTY = '(empty)';

/** "Somebody else changed this record": both values of each field, and a choice between them. */
export function ConflictWindow({ describe, before, wanted, names, now, fields, onDecide }: ConflictWindowProps) {
  const { user } = useSession();
  const { timeZone } = useArea();
  const [sides, setSides] = useState<Readonly<Record<string, Side>>>({});
  const [tried, setTried] = useState(false);
  const self = now.values['LastModifiedById'] === user.id;
  const who = now.display['LastModifiedById'] || 'Somebody else';
  const at = now.values['LastModifiedDate'];
  const mine = (name: string): string => {
    const field = fieldNamed(describe, name);
    const value = wanted[name];
    if (!field || value === null || value === undefined || value === '') return '';
    const type = typeOf(field);
    if (type === 'boolean') return value === true ? 'Ticked' : 'Not ticked';
    if (type === 'reference') return names[name] ?? String(value);
    return type === 'richtext' ? wordsOf(String(value)) : draftText(field, value, timeZone);
  };
  const theirs = (record: Pick<RecordView, 'values' | 'display'>, name: string): string => {
    const value = record.values[name];
    return typeof value === 'boolean' ? (value ? 'Ticked' : 'Not ticked') : wordsAt(record, name);
  };
  const decide = (): void => {
    setTried(true);
    if (fields.every((f) => sides[f])) onDecide({ letGo: fields.filter((f) => sides[f] === 'theirs') });
  };
  const all = (side: Side): void => setSides(Object.fromEntries(fields.map((f) => [f, side])));
  return (
    <Modal title={self ? 'This record was changed meanwhile' : 'Somebody else changed this record'} onClose={() => onDecide(null)} className="dl-conflict"
      footer={<><Button onClick={() => onDecide(null)}>Back to My Changes</Button><Button variant="brand" onClick={decide}>Save</Button></>}>
      <InlineAlert variant="warning">
        {self ? 'You saved it yourself in another window' : `${who} saved it`}{typeof at === 'string' ? ` on ${formatDateTime(at, timeZone)}` : ''}, while you were editing. Choose which value stays. Everything else you changed is saved as you entered it.
      </InlineAlert>
      {fields.length > 1 && <p className="dl-conflict-all"><Button variant="base" onClick={() => all('mine')}>Take all of mine</Button><Button variant="base" onClick={() => all('theirs')}>{self ? 'Take all that is saved' : `Take all of ${who}`}</Button></p>}
      <div className="dl-form">
        {fields.map((f) => (
          <RadioGroup<Side> key={f} label={labelOf(describe, f)} required value={sides[f] ?? null} onChange={(side) => setSides((s) => ({ ...s, [f]: side }))}
            error={tried && !sides[f] ? 'Choose one.' : null} hint={`When you opened it: ${theirs(before, f) || EMPTY}`}
            options={[{ value: 'mine', label: 'Yours', description: mine(f) || EMPTY }, { value: 'theirs', label: self ? 'Saved' : who, description: theirs(now, f) || EMPTY }]} />
        ))}
      </div>
    </Modal>
  );
}
