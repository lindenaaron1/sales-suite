import { useEffect, useMemo, useState } from 'react';
import type { ActionView, StartPlace } from '../../../../packages/platform/src/api.js';
import type { JsonObject } from '../../../../packages/platform/src/contracts.js';
import { flagOf, textOf, valuesOf } from '../../../../packages/platform/src/page-engine/index.js';
import { useUnsaved } from '../../lib/unsaved';
import { Button, Card, Icon, iconOr, InlineAlert, inSentence, RichText, SearchInput, useToast, webHref } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useDescribe, useLoad, useObject, useSession } from '../api/context';
import { useRecordEdit } from '../fields/edit';
import { EditFooter } from '../fields/EditFooter';
import { PageField } from '../fields/PageField';
import { bodyOfTab, hrefOfTab } from '../nav/tabs';
import { useLinks } from '../nav/context';
import { afterPress } from '../page/AfterPress';
import { usePage } from '../page/context';
import { Kept } from '../page/Kept';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { FlowBody, FlowButtons, hasButtons, useFlow } from '../record/FlowScreens';
import { sectionsOf } from '../record/action-layout';
import { Answer, Stencil } from '../ui/Stencil';

function Text({ component }: ComponentProps) {
  const text = <RichText html={textOf(component, 'richTextValue')} pictures="any" />;
  return flagOf(component, 'decorate') ? <div className="dl-plain-text">{text}</div> : <div>{text}</div>;
}

/** `recordId={!Record.Id}` and `stage={!Record.StageName}` become this record's values. */
export function flowInputs(given: readonly string[], record: { readonly id: string; readonly values: Readonly<Record<string, unknown>> } | null): JsonObject {
  return Object.fromEntries(given.flatMap((text) => {
    const at = text.indexOf('=');
    if (at < 1) return [];
    const path = /^\{!(?:Record|\w+)\.(\w+)\}$/.exec(text.slice(at + 1))?.[1];
    const value = path ? (path === 'Id' ? record?.id : record?.values[path]) ?? null : text.slice(at + 1);
    return [[text.slice(0, at), (value === 'true' ? true : value) as JsonObject[string]]];
  }));
}
function Flow({ component }: ComponentProps) {
  const { mode, record, hooks, resolved } = usePage();
  const name = textOf(component, 'flowName');
  if (mode === 'edit') return <Card title={(name && hooks.flowLabel?.(name)) || name || 'Automation'} icon="standard:flow"><InlineAlert>Automations don&apos;t run on the canvas, so nothing is made or changed by accident.</InlineAlert></Card>;
  if (!name) return null;
  return (
    <Kept id={`${component.identifier}/${name}`} label="The automation">
      <RunningFlow name={name} recordId={record?.id ?? null} inputs={flowInputs(valuesOf(component, 'flowArguments'), record)} two={textOf(component, 'flowLayout') === 'twoColumns'} page={resolved.page.name} part={component.identifier} />
    </Kept>
  );
}
interface RunningFlowProps { readonly name: string; readonly recordId: string | null; readonly inputs: JsonObject; readonly two: boolean; readonly page: string; readonly part: string }
/**
 * It runs once each time the page opens, however often its tab is opened. After a run that showed a screen it stands at its first screen again; one without
 * screens has ended at once and waits for the person, whatever its own changes do to the page.
 */
export function RunningFlow({ name, recordId, inputs, two, page, part }: RunningFlowProps) {
  const { apply } = useActions();
  const [ended, setEnded] = useState(false);
  const place = useMemo((): StartPlace => ({ kind: 'page', name: page, part, record: recordId }), [page, part, recordId]);
  const again = (): void => {
    setEnded(false);
    run.restart();
  };
  const run = useFlow(name, recordId, inputs, (result) => {
    apply(result);
    if (run.screen) again();
    else setEnded(true);
  }, place);
  useUnsaved(run.touched);
  if (ended) return <Card><div className="dl-empty"><p className="dl-none">Done</p><Button onClick={again}>Run again</Button></div></Card>;
  // Nothing is left to press when it failed before its first screen.
  const stuck = run.problem !== null && run.screen === null && !run.busy;
  return (
    <Card title={run.screen?.showHeader === false ? undefined : run.screen?.label} footer={hasButtons(run) ? <div className="dl-publisher-foot"><FlowButtons run={run} /></div> : undefined} className={two ? 'dl-flow-two' : undefined}>
      <FlowBody run={run} />
      {stuck && <Button onClick={again}>Run again</Button>}
    </Card>
  );
}

function RelatedRecord({ component }: ComponentProps) {
  const crm = useCrm();
  const { record, describe, made, resolved } = usePage();
  const path = textOf(component, 'lookupFieldName').replace(/^Record\./, '');
  const lookup = describe?.fields.find((f) => f.name === path || f.relationshipName === path);
  const id = path === 'Id' ? record?.id : lookup && record?.values[lookup.name];
  const object = path === 'Id' ? record?.object : lookup?.referenceTo?.find((o) => (id ? objectMatches(o, String(id)) : true)) ?? lookup?.referenceTo?.[0];
  const session = useSession();
  function objectMatches(name: string, of: string): boolean { return session.objects.some((o) => o.name === name && of.startsWith(o.keyPrefix)); }
  const label = useObject(object)?.label ?? 'Related Record';
  const { run } = useActions();
  const toast = useToast();
  const createAction = actionNameOn(object, textOf(component, 'createQuickActionName'));
  const createOne = async (): Promise<void> => {
    try {
      run(await crm.actionView(createAction), { object: record!.object, ids: [record!.id], record, shownBy: { page: resolved.page.name, part: component.identifier } });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  if (made || !record) return <Card title={textOf(component, 'titleFieldName') || label}><InlineAlert>The fields of the update action show here.</InlineAlert></Card>;
  if (!id || !object) {
    return <Card title={textOf(component, 'titleFieldName') || label}><div className="dl-empty"><p className="dl-none">No {inSentence(label)} is linked to this record.</p>{createAction && <Button onClick={() => void createOne()}>New {label}</Button>}</div></Card>;
  }
  return <RelatedFields key={String(id)} crm={crm} object={object} id={String(id)} title={textOf(component, 'titleFieldName')} action={actionNameOn(object, textOf(component, 'updateQuickActionName'))} />;
}
/** The setting may leave out the object: `Update_Fees` on a lookup to an account is `Account.Update_Fees`. */
const actionNameOn = (object: string | undefined, name: string): string => (name && object && !name.includes('.') ? `${object}.${name}` : name);
function RelatedFields({ crm, object, id, title, action }: { readonly crm: ReturnType<typeof useCrm>; readonly object: string; readonly id: string; readonly title: string; readonly action: string }) {
  const describe = useDescribe(object);
  const links = useLinks();
  const def = useObject(object);
  const loaded = useLoad(id, () => crm.record(object, id));
  const edit = useRecordEdit(loaded.data, true, loaded.reload);
  const design = useLoad(action || null, () => crm.actionView(action));
  const body = design.data?.body;
  const compact = describe?.fields.filter((f) => f.required || f.name === describe.nameField).map((f) => f.name).slice(0, 6) ?? [];
  const fields = body ? sectionsOf(body).flatMap((s) => s.columns.flat().flatMap((c) => (c.field ? [c.field] : []))) : compact;
  return (
    <Card title={title || loaded.data?.display[def?.nameField ?? 'Name'] || def?.label} href={links.record(object, id)} icon={iconOr(def?.icon ?? '')}>
      <Answer of={loaded}>{(record) => (describe && !(design.loading && !design.data) ? <div className="dl-columns">{fields.map((f) => <PageField key={f} describe={describe} record={record} path={f} edit={edit} />)}</div> : <Stencil />)}</Answer>
      {edit.active && <EditFooter edit={edit} />}
    </Card>
  );
}

function Duplicates({ component }: ComponentProps) {
  const crm = useCrm();
  const links = useLinks();
  const toast = useToast();
  const { record, made } = usePage();
  const object = useObject(record?.object);
  const how = textOf(component, 'displayOption');
  const found = useLoad(record && !made ? record.id : null, async () => (await crm.duplicates(record!.object, record!.values)).matches.filter((m) => m.id !== record!.id));
  const n = found.data?.length ?? 0;
  const words = n === 1 ? `We found 1 potential duplicate of this ${object?.label}.` : `We found ${n || 'no'} potential duplicates of this ${object?.label}.`;
  useEffect(() => {
    if (n > 0 && how !== 'Card') toast({ variant: 'warning', title: words });
  }, [n, how, words, toast]);
  if (how === 'Toast' && !made) return null;
  return (
    <Card title={words} icon="standard:merge">
      {n > 0 && <ul className="dl-rows">{found.data!.map((m) => <li key={m.id}><a href={links.record(m.object, m.id)}>{m.display[object?.nameField ?? 'Name']}</a></li>)}</ul>}
    </Card>
  );
}

function Consent() {
  const { record } = usePage();
  return (
    <Card title="Privacy Consent Status" icon="standard:individual">
      <table className="slds-table slds-table_cell-buffer">
        <thead><tr><th scope="col">Subscription</th><th scope="col">Status</th></tr></thead>
        <tbody>
          <tr><td>Marketing Email</td><td>{record?.values['HasOptedOutOfEmail'] === true ? 'Opted Out' : '--None--'}</td></tr>
        </tbody>
      </table>
    </Card>
  );
}

function Launchpad({ component }: ComponentProps) {
  const { tabs = [] } = useSession();
  const links = useLinks();
  const items = valuesOf(component, 'items').flatMap((item) => {
    const at = item.search(/=https?:\/\//i);
    if (at > 0) return [{ id: item, label: item.slice(0, at), href: webHref(item.slice(at + 1)) ?? '', icon: 'standard:link', away: true }];
    const tab = tabs.find((t) => t.name === item);
    return tab ? [{ id: item, label: tab.label, href: hrefOfTab(tab, links), icon: bodyOfTab(tab).icon ?? '', away: false }] : [];
  });
  return (
    <Card title={textOf(component, 'title')}>
      {items.length ? <div className="dl-launch">{items.map((i) => <a key={i.id} href={i.href} {...(i.away && { target: '_blank', rel: 'noreferrer' })}><Icon name={iconOr(i.icon)} size="small" />{i.label}</a>)}</div> : <p className="dl-none">No shortcuts have been chosen.</p>}
    </Card>
  );
}

const TOPICS: readonly { readonly type: ActionView['type']; readonly label: string }[] = [{ type: 'flow', label: 'Automations' }, { type: 'quickAction', label: 'Quick Actions' }];
/** The automations and quick actions a person can start from this record. */
function LauncherCard({ title, search, topics }: { readonly title: string; readonly search: boolean; readonly topics: boolean }) {
  const { record, resolved } = usePage();
  const { run } = useActions();
  const [asked, setAsked] = useState('');
  const groups = TOPICS.map((t) => ({ ...t, actions: resolved.actions.filter((a) => a.type === t.type && a.label.toLowerCase().includes(asked.trim().toLowerCase())) })).filter((t) => t.actions.length > 0);
  return (
    <Card title={title} icon="standard:action_list_component">
      {search && <div className="dl-pad"><SearchInput label="Search actions" placeholder="Search actions..." value={asked} onChange={setAsked} /></div>}
      {groups.map((t) => (
        <div key={t.type}>
          {topics && <h3 className="slds-text-title dl-pad">{t.label}</h3>}
          <ul className="dl-rows">{t.actions.map((a) => <li key={a.name}><Button variant="base" onClick={() => record && run(a, { object: record.object, ids: [record.id], record })}>{a.label}</Button></li>)}</ul>
        </div>
      ))}
      {!groups.length && <p className="dl-none">{asked.trim() ? 'No actions found.' : 'No actions to show.'}</p>}
    </Card>
  );
}
const Launcher = ({ component }: ComponentProps) => <LauncherCard title={textOf(component, 'title')} search topics={flagOf(component, 'showTopicsLabel')} />;
const NextActions = ({ component }: ComponentProps) => <LauncherCard title={textOf(component, 'title')} search={false} topics={false} />;

export const MISC: readonly DrawnComponent[] = [
  { name: 'flexipage:richText', draw: Text },
  { name: 'flowruntime:interview', draw: afterPress(Flow) },
  { name: 'console:relatedRecord', draw: RelatedRecord },
  { name: 'runtime_sales_merge:mergeCandidatesPreviewCard', draw: Duplicates },
  { name: 'force:privacyConsentStatus', draw: Consent },
  { name: 'flexipage:launchpad', draw: Launchpad },
  { name: 'forceActionLauncher:launcher', draw: Launcher },
  { name: 'interaction_explorer:actionsAndRecommendations', draw: NextActions },
];
