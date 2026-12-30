import { useState } from 'react';
import type { RolesView, Sharing as Share } from '../../../../packages/platform/src/team-api.js';
import { Card, Combobox, ConfirmModal, Icon, iconOr, InlineAlert, useToast } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting } from './parts';
import { useProof } from './Prove';

const CHOICES: readonly { readonly value: Share; readonly label: string; readonly description: string }[] = [
  { value: 'private', label: 'Only the owner and those above', description: 'The owner, the managers above them, and admins.' },
  { value: 'read', label: 'Everybody can read', description: 'Only the owner, the managers above them, and admins can change them.' },
  { value: 'edit', label: 'Everybody can read and change', description: 'Deleting stays with the owner, the managers above them, and admins.' },
];
const RANK: Readonly<Record<Share, number>> = { private: 0, read: 1, edit: 2 };
/** The server closes private notes and private events to everybody but their own person, also on records that are open. */
const WHAT_HANGS_ON_THEM = 'The notes, tasks, events and files on them are seen too. Only a note or an event that is marked as private stays closed.';
type ObjectRow = RolesView['objects'][number];

/** Who sees whose records: one choice for each object. */
export function Sharing({ team }: SettingsPageProps) {
  const toast = useToast();
  const roles = useAsk(team.roles);
  const { busy, error, say, save } = useSaving();
  const { prove, question } = useProof();
  const [asked, setAsked] = useState<{ readonly object: ObjectRow; readonly to: Share } | null>(null);
  const view = roles.data;
  if (!view) return <Waiting of={roles} />;
  const set = async (object: ObjectRow, to: Share): Promise<void> => {
    const answer = await save(() => prove((proof) => team.share(object.name, to, proof)));
    setAsked(null);
    if (!answer) return;
    roles.set(answer.done);
    toast({ variant: 'success', title: `Saved for ${object.label}.` });
  };
  const pick = (object: ObjectRow, to: Share): void => {
    say(null);
    if (to !== object.sharing) setAsked({ object, to });
  };
  const wider = asked !== null && RANK[asked.to] > RANK[asked.object.sharing!];
  const own = view.objects.filter((o) => o.sharing !== null);
  const following = view.objects.filter((o) => o.sharing === null);
  const labels = new Map(view.objects.map((o) => [o.name, o.label]));
  return (
    <div className="st-cards">
      <InlineAlert variant="info">Every record has an owner. Here you choose who else sees it. What somebody may do with the records they see is set under "Roles".</InlineAlert>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card title="Who sees whose records?" icon="standard:groups" flush>
        <ul className="st-share">
          {own.map((o) => (
            <li key={o.name}>
              <span className="st-object"><Icon name={iconOr(o.icon)} size="small" /><span>{o.label}</span></span>
              <Combobox label={`Who sees records of ${o.label}`} hideLabel options={CHOICES} value={o.sharing} disabled={busy} onChange={(v) => { if (v) pick(o, v as Share); }} />
            </li>
          ))}
        </ul>
      </Card>
      {following.length ? (
        <Card title="These go with others" icon="standard:relationship">
          <div className="st-form">
            <p>They have no owner of their own. Whoever sees the record they belong to sees them too.</p>
            <dl className="st-facts">{following.map((o) => <div key={o.name} className="st-fact"><dt>{o.label}</dt><dd>{o.follows.map((f) => labels.get(f) ?? f).join(', ')}</dd></div>)}</dl>
          </div>
        </Card>
      ) : null}
      {asked ? (
        <ConfirmModal title={wider ? `Open ${asked.object.label} to everybody` : asked.to === 'read' ? `Let everybody only read ${asked.object.label}` : `Close ${asked.object.label} again`} confirmLabel={wider ? 'Open' : asked.to === 'read' ? 'Change' : 'Close'} busy={busy} onCancel={() => setAsked(null)} onConfirm={() => void set(asked.object, asked.to)}>
          {!wider ? (asked.to === 'read' ? 'From their next click on, only the owner, the managers above them and admins can change these records. Everybody can still read them.' : 'From their next click on, everybody else stops seeing these records: only the owner, the managers above them and admins do. Nothing is deleted.')
            : <>{asked.to === 'edit' ? 'Everybody in the team sees all of these records and can change them' : 'Everybody in the team sees all of these records'}, also those that are there already. {WHAT_HANGS_ON_THEM}</>}
        </ConfirmModal>
      ) : null}
      {question}
    </div>
  );
}
