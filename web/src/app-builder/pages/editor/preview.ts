import { useMemo } from 'react';
import type { BuilderApi } from '../../api/client';
import { useApi, useCrm, useDesigns, useLoad, useSession, type Loaded } from '../../frame/context';
import type { Crm } from '../../../sales/api/client';
import { buttonText, GLOBAL_ACTIONS, type Design, type JsonObject, type PageBody, type QuerySpec, type ResolvedPage } from '../../engine';

export type Preview = Omit<ResolvedPage, 'page'>;
const NOTHING: Preview = { layout: null, compactLayout: null, path: null, actions: [], relatedLists: [], record: null };

/** The record the person opened last, else the newest. */
export async function defaultRecord(crm: Crm, object: string): Promise<string | null> {
  const first = async (query: Omit<QuerySpec, 'object' | 'fields' | 'limit'>) => (await crm.query({ object, fields: ['Id'], ...query, limit: 1 })).records[0]?.id;
  return (await crm.recent(object))[0]?.id || (await first({ sort: [{ field: 'LastModifiedDate', direction: 'desc' }] })) || null;
}

/** An object without a record yet: the page has the layouts all the same. */
async function layoutsOf(api: BuilderApi, object: string): Promise<Preview> {
  const [layouts, compact, objects] = await Promise.all([api.designs('layout', object), api.designs('compactLayout', object), api.designs('object')]);
  const body = objects.find((o) => o.name === object)?.body;
  const pick = (of: readonly Design[], name: unknown): Design | null => of.find((d) => typeof name === 'string' && d.name.toLowerCase() === `${object}.${name}`.toLowerCase()) ?? null;
  return { ...NOTHING, layout: pick(layouts, body?.['layoutAssignment']) ?? layouts[0] ?? null, compactLayout: pick(compact, body?.['compactLayoutAssignment'] ?? 'System_Default') };
}

/** The record the canvas shows, with its layouts. Without any, the page shows made-up values. */
export function usePreview({ type, sobjectType: object }: PageBody, chosen: string | null): Loaded<Preview> {
  const crm = useCrm();
  const api = useApi();
  return useLoad(`preview ${type} ${object ?? ''} ${chosen ?? ''}`, async () => {
    if (type === 'HomePage') {
      const { page: _, ...home } = await crm.page({ type: 'home' });
      return home;
    }
    if (type !== 'RecordPage' || !object) return NOTHING;
    const id = chosen ?? await defaultRecord(crm, object);
    if (!id) return layoutsOf(api, object);
    const { page: _, ...record } = await crm.page({ type: 'record', object, id });
    return record;
  });
}

export type ActionView = ResolvedPage['actions'][number];
export interface ActionChoice extends ActionView { readonly group: string }

const STANDARD_ACTIONS = 'Standard Actions';
const PERSON = ['Lead', 'Contact'];
/** The standard buttons. `on` lists the objects that have them; absent means every object. */
const STANDARD: readonly { readonly name: string; readonly label?: string; readonly group: string; readonly on?: readonly string[] }[] = [
  { name: 'AddToActionableList', group: STANDARD_ACTIONS, on: PERSON },
  { name: 'AddToCampaign', group: STANDARD_ACTIONS, on: PERSON },
  { name: 'AssignLabel', group: STANDARD_ACTIONS },
  { name: 'Clone', group: STANDARD_ACTIONS },
  { name: 'Convert', group: STANDARD_ACTIONS, on: ['Lead'] },
  { name: 'Delete', group: STANDARD_ACTIONS },
  { name: 'Edit', group: STANDARD_ACTIONS },
  { name: 'FindDup', group: STANDARD_ACTIONS, on: ['Lead'] },
  { name: 'CompleteTask', group: STANDARD_ACTIONS, on: ['Task'] },
  { name: 'FollowUpTask', group: STANDARD_ACTIONS, on: ['Task'] },
  { name: 'FollowUpEvent', group: STANDARD_ACTIONS, on: ['Task'] },
  { name: 'PrintableView', group: STANDARD_ACTIONS },
  { name: 'NewNote', group: 'Object-Specific Quick Actions' },
  ...GLOBAL_ACTIONS.filter((a) => a.design !== null).map(({ name, label }) => ({ name, label, group: 'Global Quick Actions' })),
  { name: 'EmailHighlightAction', group: 'Productivity Actions', on: PERSON },
];
export const ACTION_GROUPS = [STANDARD_ACTIONS, 'Custom Buttons', 'Object-Specific Quick Actions', 'Global Quick Actions', 'Productivity Actions'] as const;

export function actionChoices(object: string, quickActions: readonly Design[], buttons: readonly Design[], labels: Readonly<Record<string, string>> = {}, actionNames: Readonly<Record<string, string>> = {}): readonly ActionChoice[] {
  const text = (body: JsonObject, key: string): string => (typeof body[key] === 'string' ? body[key] : '');
  const all: ActionChoice[] = [
    ...STANDARD.filter((a) => !a.on || a.on.includes(object)).map((a): ActionChoice => ({ name: a.name, label: actionNames[a.name] ?? a.label ?? buttonText(labels, a.name) ?? a.name, group: a.group, icon: null, type: 'standard', target: a.name, body: null })),
    ...buttons.filter((b) => text(b.body, 'displayType') !== 'massActionButton').map((b): ActionChoice => ({ name: b.name, label: b.label, group: 'Custom Buttons', icon: null, type: 'url', target: text(b.body, 'url'), body: b.body })),
    ...quickActions.map((q): ActionChoice => {
      const flow = text(q.body, 'type') === 'Flow';
      return { name: q.name, label: q.label, group: 'Object-Specific Quick Actions', icon: null, type: flow ? 'flow' : 'quickAction', target: flow ? text(q.body, 'flowDefinition') : q.name, body: q.body };
    }),
  ];
  return all.sort((a, b) => ACTION_GROUPS.indexOf(a.group as never) - ACTION_GROUPS.indexOf(b.group as never) || a.label.localeCompare(b.label));
}

/** Every action a page of this object may offer. */
export function useActions(object: string | null): { readonly choices: readonly ActionChoice[]; readonly reload: () => void } {
  const { data: quickActions, reload } = useDesigns(object ? 'quickAction' : null, object);
  const buttons = useDesigns(object ? 'button' : null, object).data;
  const { labels, actionNames } = useSession();
  const choices = useMemo(() => (object ? actionChoices(object, quickActions ?? [], buttons ?? [], labels, actionNames) : []), [object, quickActions, buttons, labels, actionNames]);
  return { choices, reload };
}
export const useActionChoices = (object: string | null): readonly ActionChoice[] => useActions(object).choices;

/** The words "Lead" and "Leads" of an object. */
export function useObjectWords(name: string | null): { readonly one: string; readonly many: string } {
  const object = useSession().objects.find((o) => o.name === name);
  return { one: object?.label ?? name ?? '', many: object?.labelPlural ?? name ?? '' };
}
