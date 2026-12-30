import { useState } from 'react';
import type { GiveResult } from '../../../../packages/platform/src/team-api.js';
import { createTeamApi } from '../../team/api';
import { useNames } from '../../team/names';
import { PeoplePicker } from '../../team/PeoplePicker';
import { Button, inSentence, InlineAlert, Modal, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useLoad, useObject, useTellChanges } from '../api/context';
import { Failed, Stencil } from '../ui/Stencil';

/** What the server takes at once. */
const STEP = 1000;

export interface OwnerWindowProps {
  readonly object: string;
  readonly ids: readonly string[];
  /** To the people who take turns, and not to one person. */
  readonly inTurn?: boolean;
  readonly onClose: () => void;
}

/** Two answers as one. */
export function together(a: GiveResult, b: GiveResult): GiveResult {
  const by = new Map(a.by.map((p) => [p.id, p]));
  for (const p of b.by) by.set(p.id, { ...p, records: p.records + (by.get(p.id)?.records ?? 0) });
  return { given: a.given + b.given, refused: a.refused + b.refused, by: [...by.values()] };
}
const NOTHING: GiveResult = { given: 0, refused: 0, by: [] };

/** Gives many records away in steps. `far`: what was given before a step failed. */
function useGiving({ object, ids, inTurn }: OwnerWindowProps) {
  const crm = useCrm();
  const tell = useTellChanges();
  const [left, setLeft] = useState(ids);
  const [far, setFar] = useState(NOTHING);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const give = async (to: string): Promise<GiveResult | null> => {
    const team = createTeamApi(crm.send);
    let done = far;
    let rest = left;
    setBusy(true);
    setError(null);
    try {
      while (rest.length > 0) {
        const step = rest.slice(0, STEP);
        done = together(done, inTurn ? await team.giveInTurn(object, step) : await team.give(object, step, to));
        rest = rest.slice(STEP);
      }
      return done;
    } catch (e) {
      setError(done.given > 0 ? `${done.given} of ${ids.length} were given. Then it stopped: ${messageOf(e)} Press the button again to go on.` : messageOf(e));
      return null;
    } finally {
      setLeft(rest);
      setFar(done);
      setBusy(false);
      if (done !== far) tell([...ids.map((id) => ({ object, id })), ...['Task', 'Event', 'Note'].map((moved) => ({ object: moved, id: '*' }))]);
    }
  };
  return { give, busy, error };
}

const REFUSED = 'You may only give away your own records and those of your team, to somebody whose role may open them.';

export function OwnerWindow(props: OwnerWindowProps) {
  return props.inTurn ? <InTurn {...props} /> : <ToOne {...props} />;
}

/** "Change Lead Owner", for one record or the ticked rows of a list. */
function ToOne(props: OwnerWindowProps) {
  const { object, ids, onClose } = props;
  const def = useObject(object);
  const toast = useToast();
  const names = useNames();
  const { give, busy, error } = useGiving(props);
  const [to, setTo] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const one = ids.length === 1;
  const label = def?.label ?? object;
  const submit = async (): Promise<void> => {
    setTried(true);
    setRefused(null);
    if (!to) return;
    const done = await give(to);
    if (!done) return;
    if (done.given === 0) return setRefused(one ? `This record could not be given away. ${REFUSED}` : `None of these records could be given away. ${REFUSED}`);
    const name = names.data?.find((n) => n.id === to)?.name ?? '';
    onClose();
    toast({ variant: done.refused ? 'warning' : 'success', title: one ? `${name} now owns the record.` : `${name} now owns ${done.given} ${inSentence(done.given === 1 ? label : def?.labelPlural ?? object)}.`, message: done.refused ? `${done.refused} stayed as they were. ${REFUSED}` : undefined });
    return undefined;
  };
  const problem = error ?? refused;
  return (
    <Modal title={one ? `Change ${label} Owner` : `Change Owner (${ids.length})`} onClose={onClose} requiredNote
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || !names.data} onClick={() => void submit()}>Change Owner</Button></>}>
      {problem && <InlineAlert variant="error">{problem}</InlineAlert>}
      {names.data ? (
        <div className="dl-form dl-owner">
          <PeoplePicker label="New Owner" required autoFocus value={to} onChange={setTo} error={tried && !to ? 'Choose a person.' : null} />
          <p className="dl-none">{`Afterwards you may not see ${one ? 'it' : 'them'} any more, if ${one ? 'it is' : 'they are'} not shared with you.`}</p>
        </div>
      ) : names.error ? <Failed of={names} /> : <Stencil rows={2} />}
    </Modal>
  );
}

/** "Give Out in Turn": the next person in the list gets the next record. Says afterwards who got how many. */
function InTurn(props: OwnerWindowProps) {
  const { object, ids, onClose } = props;
  const def = useObject(object);
  const { give, busy, error } = useGiving(props);
  const [done, setDone] = useState<GiveResult | null>(null);
  const crm = useCrm();
  const turns = useLoad(object, () => createTeamApi(crm.send).turns(object));
  const nobody = turns.data !== null && turns.data.next === null;
  const many = (n: number): string => `${n} ${inSentence((n === 1 ? def?.label : def?.labelPlural) ?? object)}`;
  if (done) {
    return (
      <Modal title="Give Out in Turn" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Done</Button>}>
        <InlineAlert variant={done.given === 0 ? 'error' : done.refused ? 'warning' : 'success'}>{done.given === 0 ? 'Nothing was given out.' : `${many(done.given)} ${done.given === 1 ? 'was' : 'were'} given out.`}{done.refused ? ` ${done.refused} stayed as they were. ${REFUSED}` : ''}</InlineAlert>
        {done.by.length > 0 && <ul className="dl-turns">{done.by.map((p) => <li key={p.id}><span>{p.name}</span><b>{p.records}</b></li>)}</ul>}
      </Modal>
    );
  }
  return (
    <Modal title="Give Out in Turn" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || nobody} onClick={() => void give('').then(setDone)}>Give Out</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      {nobody ? <InlineAlert variant="info">Nobody takes turns yet, so nothing can be given out.</InlineAlert>
        : <p>{many(ids.length)} will go to the people who take turns: the first to the next person in the list, the second to the one after, and so on.</p>}
      <p className="dl-none">An admin keeps the list in Settings, under Giving out leads.</p>
    </Modal>
  );
}
