import { useMemo, useState } from 'react';
import { PROGRAM_RIGHTS, RECORD_RIGHTS, type ProgramRight, type RecordRight, type RolesView, type RoleView } from '../../../../packages/platform/src/team-api.js';
import { useAskToLeave, useUnsaved } from '../../lib/unsaved';
import { Button, Card, Checkbox, Icon, iconOr, InlineAlert, RadioGroup, SearchInput, useToast } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting } from './parts';
import { useProof } from './Prove';

const RIGHTS: Readonly<Record<RecordRight, { readonly label: string; readonly text: string }>> = {
  see: { label: 'See', text: 'Open records and find them in lists, search and reports.' },
  create: { label: 'Create', text: 'Make new records.' },
  edit: { label: 'Edit', text: 'Change records.' },
  delete: { label: 'Delete', text: 'Delete records of their own or their team.' },
  import: { label: 'Import', text: 'Bring in records from a file.' },
  export: { label: 'Export', text: 'Take records out as a file.' },
};
const PROGRAM: Readonly<Record<ProgramRight, { readonly label: string; readonly text: string }>> = {
  builder: { label: 'Use the App Builder', text: 'Change apps, pages, fields and automations for everybody. What they build can reach every record, so give it only to somebody you would make an admin.' },
  reports: { label: 'Make reports and dashboards', text: 'Without it the tabs Reports and Dashboards are not there. Each person sees in them only what they may see anyway.' },
  transfer: { label: 'Give away records of the team', text: 'Change the owner of records that belong to people below them.' },
};
type Rights = Readonly<Record<RecordRight, boolean>>;
interface Draft { readonly objects: RoleView['objects']; readonly program: RoleView['program'] }
/** The server names the objects of a role in small letters, and the list of objects as their designs do. */
export const draftOf = ({ objects, program }: Pick<RoleView, 'objects' | 'program'>): Draft => ({ objects: Object.fromEntries(Object.entries(objects).map(([name, rights]) => [name.toLowerCase(), rights])), program });

/** Without "see" the rest means nothing, and anything else needs it. */
export function withRight(rights: Rights, right: RecordRight, on: boolean): Rights {
  if (right === 'see' && !on) return Object.fromEntries(RECORD_RIGHTS.map((r) => [r, false])) as unknown as Rights;
  return { ...rights, [right]: on, ...(on && { see: true }) };
}

/** What each role may do: one role at a time, a row for each object. */
export function Roles({ team }: SettingsPageProps) {
  const roles = useAsk(team.roles);
  const [chosen, setChosen] = useState<string | null>(null);
  const ask = useAskToLeave();
  const view = roles.data;
  if (!view) return <Waiting of={roles} />;
  const role = view.roles.find((r) => r.id === chosen) ?? view.roles.find((r) => !r.admin) ?? view.roles[0]!;
  return (
    <div className="st-cards st-cards_wide">
      <Card>
        <div className="st-form">
          <RadioGroup look="button" label="Role" options={view.roles.map((r) => ({ value: r.id, label: r.label }))} value={role.id} onChange={(id) => ask(() => setChosen(id))} />
          <p>{role.description}</p>
        </div>
      </Card>
      {role.admin ? <InlineAlert variant="info">{role.label} may do everything and sees every record. This can't be changed.</InlineAlert>
        : <OneRole key={role.id} role={role} view={view} team={team} onSaved={(next) => roles.set({ ...view, roles: view.roles.map((r) => (r.id === next.id ? next : r)) })} />}
    </div>
  );
}

function OneRole({ role, view, team, onSaved }: Pick<SettingsPageProps, 'team'> & { readonly role: RoleView; readonly view: RolesView; readonly onSaved: (role: RoleView) => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(() => draftOf(role));
  const [search, setSearch] = useState('');
  const { busy, error, save } = useSaving();
  const { prove, question } = useProof();
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(role));
  const labels = useMemo(() => new Map(view.objects.map((o) => [o.name, o.label])), [view.objects]);
  useUnsaved(dirty);
  const send = async (): Promise<void> => {
    const answer = await save(() => prove((proof) => team.saveRole(role.id, draft, proof)));
    if (!answer) return;
    setDraft(draftOf(answer.done));
    onSaved(answer.done);
    toast({ variant: 'success', title: `The role ${role.label} was saved.`, message: 'It counts at once. A page that is open shows it when it is loaded anew.' });
  };
  const shown = view.objects.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()));
  const buttons = <><Button disabled={!dirty || busy} onClick={() => setDraft(draftOf(role))}>Undo Changes</Button><Button variant="brand" disabled={!dirty || busy} onClick={() => void send()}>Save</Button></>;
  return (
    <>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card title="What they may do with records" icon="standard:data_model" flush actions={buttons}>
        <div className="st-tools"><SearchInput label="Search the objects" placeholder="Search..." value={search} onChange={setSearch} /></div>
        <p className="st-more">Which records these are is another question: their own, those of their team, and what "Sharing" opens to everybody.</p>
        <div className="st-scroll">
          <table className="st-table st-rights">
            <thead><tr><th scope="col">Object</th>{RECORD_RIGHTS.map((r) => <th key={r} scope="col">{RIGHTS[r].label}</th>)}</tr></thead>
            <tbody>
              {shown.map((o) => {
                const key = o.name.toLowerCase();
                const rights = draft.objects[key] ?? role.others;
                return (
                  <tr key={o.name}>
                    <th scope="row"><span className="st-object"><Icon name={iconOr(o.icon)} size="small" /><span>{o.label}{o.follows.length ? <span className="st-follows">Goes with {o.follows.map((f) => labels.get(f) ?? f).join(', ')}</span> : null}</span></span></th>
                    {RECORD_RIGHTS.map((r) => <td key={r}><Checkbox label={`${o.label}: ${RIGHTS[r].label}`} hideLabel checked={rights[r]} onChange={(on) => setDraft((d) => ({ ...d, objects: { ...d.objects, [key]: withRight(d.objects[key] ?? role.others, r, on) } }))} /></td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <dl className="st-facts st-more">{RECORD_RIGHTS.map((r) => <div key={r} className="st-fact"><dt>{RIGHTS[r].label}</dt><dd>{RIGHTS[r].text}</dd></div>)}</dl>
        <p className="st-more lb-weak">An object that is made later starts with: {RECORD_RIGHTS.filter((r) => role.others[r]).map((r) => RIGHTS[r].label.toLowerCase()).join(', ') || 'nothing'}.</p>
      </Card>
      <Card title="What else they may do" icon="standard:actions_and_buttons" actions={buttons}>
        <div className="st-form">
          {PROGRAM_RIGHTS.map((r) => <div key={r}><Checkbox label={PROGRAM[r].label} checked={draft.program[r]} onChange={(on) => setDraft((d) => ({ ...d, program: { ...d.program, [r]: on } }))} /><p className="lb-weak st-under-tick">{PROGRAM[r].text}</p></div>)}
        </div>
      </Card>
      {question}
    </>
  );
}
