import { z } from 'zod';
import { FORMATS, KINDS } from '../formats/index.js';
import { componentLines, templateLines } from '../formats/pages.js';
import { designsOf, eitherWay, getDesign, linkOf, listDesigns, namesAbout, typesOf, type DesignView } from '../links.js';
import { describe, designOrNull, type FieldView } from '../names.js';
import { seg, type Program } from '../program.js';
import { LOOKS, tool, type Tool } from '../tool.js';
import { appsThere } from './start.js';

export const stateOf = ({ version, activeVersion }: Pick<DesignView, 'version' | 'activeVersion'>): string =>
  activeVersion === null ? 'not switched on' : activeVersion === version ? 'in use' : `version ${activeVersion} is in use, version ${version} is not switched on yet`;

/** The words of the App Builder for the types that fields have inside. */
const TYPE_WORDS: Readonly<Record<string, string>> = {
  string: 'Text', textarea: 'TextArea', longtextarea: 'LongTextArea', richtext: 'Html', double: 'Number', int: 'Number', currency: 'Currency', percent: 'Percent', boolean: 'Checkbox', date: 'Date', datetime: 'DateTime', time: 'Time',
  email: 'Email', phone: 'Phone', url: 'Url', picklist: 'Picklist', multipicklist: 'MultiselectPicklist', reference: 'Lookup', autonumber: 'AutoNumber', rollup: 'Summary', formula: 'Formula', encryptedstring: 'EncryptedText', location: 'Location',
};

/** One field in as few words as it takes. */
export function fieldLine(f: FieldView): Record<string, unknown> {
  return {
    name: f.name, label: f.label, type: TYPE_WORDS[f.type] ?? f.type,
    ...(f.required && f.createable !== false && { required: true }), ...(f.unique && { unique: true }),
    ...(f.referenceTo?.length && { leads_to: f.referenceTo, ...(f.relationshipName && { path: `${f.relationshipName}.Name` }) }),
    ...(f.picklist && { values: f.picklist.filter((v) => v.active !== false).map((v) => v.value) }),
    ...(f.formula && { formula: f.formula }), ...(f.helpText && { help_text: f.helpText }),
    ...(f.createable === false && f.updateable === false && { read_only: true }),
  };
}

const NOT_SHOWN = new Set(['IsDeleted', 'SystemModstamp']);

async function objectParts(program: Program, object: string) {
  const [view, lists, pages, layout, design, rules, flows, reports, types] = await Promise.all([
    describe(program, object), designsOf(program, 'listView', object), designsOf(program, 'page', object),
    program.call<{ readonly layout: DesignView | null }>('GET', `/objects/${seg(object)}/layout`), getDesign(program, 'object', object),
    designsOf(program, 'validationRule', object), designsOf(program, 'flow', object), designsOf(program, 'report', object), typesOf(program, object),
  ]);
  const compact = design.body['compactLayoutAssignment'];
  const strip = typeof compact === 'string' && compact ? await designOrNull(program, 'compactLayout', `${object}.${compact}`) : null;
  return {
    name: view.name, label: view.label, several: view.labelPlural,
    fields: view.fields.filter((f) => !NOT_SHOWN.has(f.name)).map(fieldLine),
    layout: layout.layout?.name ?? null,
    at_the_top_of_the_page: strip ? { compactLayout: strip.name, fields: strip.body['fields'] } : 'No compactLayout is named yet, so the page shows the usual fields.',
    record_pages: pages.filter((p) => p.body['type'] === 'RecordPage').map((p) => ({ name: p.name, label: p.label, state: stateOf(p) })),
    list_views: lists.map((l) => ({ name: l.name, label: l.label, columns: l.body['columns'] })),
    rules: rules.map((r) => ({ name: r.name, label: r.label, active: r.body['active'] === true })),
    automations: flows.map((f) => ({ name: f.name, label: f.label, state: stateOf(f) })),
    report_types: types,
    reports: reports.map((r) => ({ name: r.name, label: r.label })),
  };
}

const CANT_BUILD = 'This person can\'t build, so pages, rules, automations and formulas are left out. An admin of the team can build, and can give them that right.';

/** The same for a person who may not build: what their own pages show of it. */
async function objectForOthers(program: Program, object: string) {
  const view = await describe(program, object);
  const { lists, reports } = await namesAbout(program, object);
  return {
    name: view.name, label: view.label, several: view.labelPlural,
    fields: view.fields.filter((f) => !NOT_SHOWN.has(f.name)).map((f) => fieldLine({ ...f, formula: null })),
    list_views: lists.map((l) => ({ name: `${object}.${l.name.split('.').at(-1)}`, label: l.label, columns: l.columns })), reports, left_out: CANT_BUILD,
  };
}

const byKind = (names: readonly string[]): string => names.join(', ');

export const LOOK: readonly Tool[] = [
  tool({
    name: 'list_apps', title: 'List the apps', marks: LOOKS,
    description: 'Lists the apps in the program with their tabs and links. Sales came with it, the others were made here. For a person who may not build it names their reports and dashboards as well.',
    input: {},
    run: async (_, { program }) => {
      const { apps, names } = await appsThere(program);
      return { data: { apps, ...(names && { reports: names.reports, dashboards: names.dashboards }) } };
    },
  }),
  tool({
    name: 'list_designs', title: 'List what is built', marks: LOOKS, builds: true,
    description: `Lists everything of one kind, with API name, label and whether it is in use. Kinds: ${byKind(KINDS)}. "flow" is an automation.`,
    input: {
      kind: z.enum(KINDS),
      object: z.string().optional().describe('Only those that have to do with this object: Job__c.'),
      only_made_here: z.boolean().default(false).describe('Leaves out what came with the program and was never changed.'),
    },
    run: async ({ kind, object, only_made_here }, { program }) => {
      const designs = (await (object ? designsOf(program, kind, object) : listDesigns(program, kind))).filter((d) => !only_made_here || d.updatedBy !== 'build');
      return { data: { kind, designs: designs.map((d) => ({ name: d.name, label: d.label, state: stateOf(d) })) } };
    },
  }),
  tool({
    name: 'get_design', title: 'Read a design', marks: LOOKS, builds: true,
    description: 'Returns one design with its whole body and its version. Read it before you change it: change the body, keep the rest as it is, and send it back with save_design and this version.',
    input: { kind: z.enum(KINDS), name: z.string().min(1).describe('The API name.'), version: z.int().min(1).optional().describe('An earlier version, to look at. Left out: the newest.') },
    run: async ({ kind, name, version }, { program }) => {
      const design = version === undefined ? await getDesign(program, kind, name) : await program.call<DesignView>('GET', `/builder/designs/${kind}/${seg(name)}?version=${version}`);
      return { data: { kind, name: design.name, label: design.label, version: design.version, state: stateOf(design), ...(design.locked && { cannot_be_changed: design.lockReason ?? true }), link: await linkOf(program, design), body: design.body } };
    },
  }),
  tool({
    name: 'where_used', title: 'See where something is used', marks: LOOKS, builds: true,
    description: 'Lists every design that uses this one, and what happens there when it goes away. Look before you rename a value or move something to the recycle bin.',
    input: { kind: z.enum(KINDS), name: z.string().min(1).describe('The API name.') },
    run: async ({ kind, name }, { program }) => {
      await getDesign(program, kind, name);
      const uses = await program.call<readonly UseView[]>('GET', `/builder/uses?kind=${kind}&name=${seg(name)}`);
      return uses.length === 0 ? { say: 'Nothing else uses it.' } : { data: { used_by: uses.map(useLine) } };
    },
  }),
  tool({
    name: 'describe_object', title: 'Look at an object', marks: LOOKS,
    description: 'Returns everything about one object (a thing that records are kept of): its fields with their types and values, layout, pages, lists, rules, automations and reports. Without an object it lists the objects. Take the API names from here, never guess them. For a person who may not build it gives the fields, lists and reports that they see.',
    input: { object: z.string().optional().describe('The API name, such as Contact or Job__c.') },
    run: async ({ object }, { program }) => {
      if (object) return { data: await eitherWay<object>(program, () => objectParts(program, object), () => objectForOthers(program, object)) };
      return {
        data: await eitherWay<object>(program, async () => {
          const all = await listDesigns(program, 'object');
          // What the program keeps for its own work (comments, followers, the versions of a file) is no thing that a person keeps records of.
          const kept = all.filter((o) => o.name.endsWith('__c') || typeof o.body['layoutAssignment'] === 'string' || o.name === 'Note');
          return { objects: kept.map((o) => ({ name: o.name, label: o.label, several: o.body['pluralLabel'] ?? o.label })), inside_the_program: all.filter((o) => !kept.includes(o)).map((o) => o.name) };
        }, ({ objects }) => ({ objects })),
      };
    },
  }),
  tool({
    name: 'get_examples', title: 'See the format and examples', marks: LOOKS, builds: true,
    description: 'Returns the format of one kind of design as JSON Schema, what to know about it, and two examples that can be saved as they are. Look at it before the first check_design or save_design of a kind.',
    input: { kind: z.enum(KINDS) },
    run: async ({ kind }, { program }) => {
      const { about, name, notes, schema, examples } = FORMATS[kind];
      // The steps an automation can call depend on the program, and this asks it whether the connection is on.
      const actions = await program.call<readonly ActionView[]>('GET', '/builder/flows/actions');
      return {
        data: {
          kind, about, name, notes: [...notes, 'What get_design shows and this format doesn\'t name belongs to the program: send it back as it is.'], body_format: schema, examples,
          ...(kind === 'page' && { templates: templateLines, components: componentLines }),
          ...(kind === 'flow' && { actions: actions.map((a) => ({ actionName: a.name, actionType: a.type, label: a.label, about: a.description, inputs: a.inputs.map((i) => `${i.name}${i.required ? '*' : ''} (${i.type}${i.collection ? ', several' : ''})`) })) }),
        },
      };
    },
  }),
];

interface ActionView {
  readonly name: string;
  readonly type: string;
  readonly label: string;
  readonly description?: string;
  readonly inputs: readonly { readonly name: string; readonly type: string; readonly required?: boolean; readonly collection?: boolean }[];
}

export interface UseView {
  readonly kind: string;
  readonly name: string;
  readonly label: string;
  readonly places: readonly string[];
  readonly letsGo?: boolean;
  readonly takeOut?: readonly { readonly kind: string; readonly name: string }[];
  readonly stays?: string;
}
export const useLine = (u: UseView): Record<string, unknown> => ({
  kind: u.kind, name: u.name, label: u.label, where: u.places,
  when_it_goes: u.letsGo ? 'It is taken out there by itself.' : u.takeOut ? 'It can be taken out there with take_out_first.' : u.stays ?? 'It has to be changed there first.',
});
