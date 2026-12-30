import { SAID } from '@sales-suite/platform/api';
import { forThePerson, NOT_KEPT } from '../for-the-person.js';
import { z } from 'zod';
import { FIELD_TYPES, KINDS, TABS, type Kind } from '../formats/index.js';
import { APP_ICONS, OBJECT_ICONS, appIcon, objectIcon } from '../icons.js';
import { appBase, designPath, getDesign, linkOf, listDesigns, listLink, tabsOf, type DesignView } from '../links.js';
import { describe, lostNames } from '../names.js';
import { PlainError, seg, type JsonObject, type Program } from '../program.js';
import { LOOKS, MAKES, SETS, need, tool, type Tool } from '../tool.js';
import { fieldLine, stateOf } from './look.js';

export interface Problem { readonly severity: 'error' | 'warning'; readonly message: string; readonly at: string | null }

const label = (what: string) => z.string().trim().min(1).max(40).describe(what);
const bodyInput = z.record(z.string(), z.unknown()).describe('The whole body, in the format that get_examples shows.');
const tellThem = (design: DesignView): string => (design.takesOut ? ` ${design.takesOut} Tell the person this in your words, and ask whether they want it.` : '');
const FLOW_ON = 'It does nothing until you switch it on with activate_design.';

/** `Estimate reminder!` -> `Estimate_reminder` */
export function apiName(from: string): string {
  const name = from.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const ready = /^[A-Za-z]/.test(name) ? name : `X_${name}`;
  return ready.slice(0, 36).replace(/_+$/, '');
}
const customName = (given: string | undefined, from: string): string => {
  const name = given ?? `${apiName(from)}__c`;
  return name.endsWith('__c') ? name : `${name}__c`;
};

const refuse = (problems: readonly string[], what: string): void => {
  if (problems.length > 0) throw new PlainError(`${what} Nothing was saved.`, null, problems);
};

/** Everything a save would say, and what the program itself lets pass. */
async function problemsOf(program: Program, kind: Kind, name: string, title: string, body: JsonObject): Promise<readonly Problem[]> {
  const lost = await lostNames(program, kind, name, body);
  const [{ problems }, more] = await Promise.all([
    program.call<{ readonly problems: readonly Problem[] }>('POST', '/builder/designs/check', { kind, name, label: title, body }),
    kind === 'dashboard' ? program.call<{ readonly problems: readonly Problem[] }>('POST', '/builder/reports/validate', { kind, body }) : { problems: [] },
  ]);
  const all = [...lost.map((message): Problem => ({ severity: 'error', message, at: null })), ...problems, ...more.problems];
  return all.filter((p, i) => all.findIndex((q) => q.message === p.message && q.at === p.at) === i);
}
const line = (p: Problem): string => (p.at ? `${p.message} (at ${p.at})` : p.message);

const layoutName = async (program: Program, object: string): Promise<string | null> =>
  (await program.call<{ readonly layout: { readonly name: string } | null }>('GET', `/objects/${seg(object)}/layout`)).layout?.name ?? null;

type Tab = (typeof TABS)[number];
const WORDS_FOR_TABS: Readonly<Record<string, Tab>> = {
  home: 'standard-home', lead: 'standard-Lead', leads: 'standard-Lead', contact: 'standard-Contact', contacts: 'standard-Contact', account: 'standard-Account', accounts: 'standard-Account', opportunity: 'standard-Opportunity',
  opportunities: 'standard-Opportunity', task: 'standard-Task', tasks: 'standard-Task', event: 'standard-Event', events: 'standard-Event', calendar: 'standard-Event', note: 'standard-Note', notes: 'standard-Note',
  campaign: 'standard-Campaign', campaigns: 'standard-Campaign', report: 'standard-report', reports: 'standard-report', dashboard: 'standard-Dashboard', dashboards: 'standard-Dashboard',
};
const tabNamed = (word: string): string => WORDS_FOR_TABS[word.toLowerCase()] ?? word;

const FILTER = z.strictObject({ field: z.string(), operation: z.enum(['equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith']), value: z.string() });

export const BUILD: readonly Tool[] = [
  tool({
    name: 'create_app', title: 'Make an app', marks: MAKES, builds: true,
    description: 'Makes an app of the person\'s own: a name, a picture and a color in the strip at the left, and its tabs. Make the objects first, because each tab has to be there. To change an app later, use get_design and save_design with the kind app.',
    input: {
      label: label('What the person calls it: Estimates.'),
      name: z.string().regex(/^[A-Za-z]\w*$/, 'The name can have letters, numbers and underscores, and starts with a letter.').optional().describe('The API name. Left out: made from the label.'),
      description: z.string().max(255).optional().describe('One sentence on what it is for.'),
      icon: z.enum(APP_ICONS).describe('The picture in the strip.'),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Give the color as # and six digits, such as #0B827C.').describe('The color behind the picture: #0B827C.'),
      tabs: z.array(z.string()).min(1).max(20).describe('From left to right; the first one opens with the app. API names of objects you made, such as Job__c, and: contacts, accounts, leads, opportunities, tasks, calendar, notes, campaigns, reports, dashboards, home.'),
    },
    run: async ({ label: title, name = apiName(title), description, icon, color, tabs }, { program }) => {
      const body: JsonObject = {
        label: title, description: description ?? null, formFactors: ['Large'], navType: 'Standard', uiType: 'Lightning', tabs: [...new Set(tabs.map(tabNamed))], utilityBar: null, emptyHome: true, icon: appIcon(icon), color,
      };
      refuse(await lostNames(program, 'app', name, body), 'A tab isn\'t there.');
      await program.call('POST', '/builder/designs', { kind: 'app', name, label: title, body, baseVersion: null, summary: 'Created' }).catch(async (error: unknown) => { throw await forThePerson(program, null, error, NOT_KEPT); });
      const made = await getDesign(program, 'app', name);
      const home = tabsOf(made).includes('standard-home') ? ' Its page Home is empty: build one (kind page, type HomePage) and switch it on with activate_design and this app, or leave the tab out.' : '';
      return { say: `The app "${made.label}" is there, with its own picture in the strip at the left.${home}`, data: { name, tabs: tabsOf(made), link: appBase(program, name) } };
    },
  }),
  tool({
    name: 'create_object', title: 'Make an object', marks: MAKES, builds: true,
    description: 'Makes a thing that the person keeps records of, such as Job or Property. With it come its layout, its record page, the lists All and Recently Viewed, its tab and its report type, all in use. Look with describe_object first whether there is one already: people are Contact, companies are Account.',
    input: {
      label: label('One of them: Job.'), plural_label: label('Several of them: Jobs.'),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*__c$/, 'The name can have letters, numbers and single underscores, and ends in __c, such as Job__c.').optional().describe('The API name, which ends in __c. Left out: made from the label.'),
      icon: z.enum(OBJECT_ICONS).describe('Its picture.'),
      description: z.string().max(1000).optional(),
      name_field_label: z.string().trim().min(1).max(80).optional().describe('What the first field is called: Job Name. Left out: the label with "Name" or "Number".'),
      number_format: z.string().max(30).optional().describe('Give this when each record gets a number by itself in place of a typed name: J-{0000}.'),
      activities: z.boolean().default(true).describe('Tasks, events and calls on its records.'),
      keep_history: z.boolean().default(true).describe('Keeps who changed which value.'),
    },
    run: async ({ label: title, plural_label, name: given, icon, description, name_field_label, number_format, activities, keep_history }, { program }) => {
      const name = customName(given, title);
      if (number_format !== undefined && !/\{0+\}/.test(number_format)) throw new PlainError('"number_format" needs the place of the number as zeros in braces, such as J-{0000}.');
      await program.call('POST', '/builder/objects', {
        name, label: title, pluralLabel: plural_label, description: description ?? '', icon: objectIcon(icon), allowActivities: activities, trackHistory: keep_history, searchable: true,
        nameField: number_format === undefined ? { type: 'Text', label: name_field_label ?? `${title} Name` } : { type: 'AutoNumber', label: name_field_label ?? `${title} Number`, displayFormat: number_format, startingNumber: 1 },
      });
      const view = await describe(program, name);
      return {
        say: `"${view.labelPlural}" is there. Now give it its fields with create_field, then the columns of its list (listView ${name}.All), then put it into an app.`,
        data: { name, layout: await layoutName(program, name), list_views: [`${name}.All`, `${name}.RecentlyViewed`], tab: name, report_type: name, link: await listLink(program, name) },
      };
    },
  }),
  tool({
    name: 'create_field', title: 'Make a field', marks: MAKES, builds: true,
    description: 'Makes one field on an object, puts it on the record page, and reads it back. One call for each field; they show in the order you make them. To change a field later, use get_design and save_design with the kind field.',
    input: {
      object: z.string().min(1).describe('The API name of the object: Job__c, or Contact.'),
      label: label('What the person sees: Price.'),
      type: z.enum([...FIELD_TYPES, 'Formula']).describe('Text up to 255 characters, TextArea a few lines, LongTextArea long notes, Html formatted text, Lookup a link to another record, Summary counts or adds up the records linked to this one, Formula works a value out, EncryptedText hidden, Location a place on the map.'),
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*__c$/, 'The name can have letters, numbers and single underscores, and ends in __c, such as Price__c.').optional().describe('The API name, which ends in __c. Left out: made from the label.'),
      help_text: z.string().max(510).optional().describe('Help beside the field.'), required: z.boolean().default(false), unique: z.boolean().default(false).describe('No two records with the same value: for Text, Email and Number.'),
      default_value: z.string().optional().describe('What a new record starts with. A plain value for Picklist, Text, Number and Checkbox (true or false); for Date and DateTime a formula such as TODAY() + 14.'),
      values: z.array(z.string().trim().min(1).max(255)).max(500).optional().describe('For Picklist and MultiselectPicklist: the values in their order.'),
      looks_up_to: z.string().optional().describe('For Lookup: the API name of the other object, such as Contact.'),
      when_deleted: z.enum(['empty_it', 'refuse', 'delete_too']).default('empty_it').describe('For Lookup: what happens here when the other record is deleted.'),
      length: z.int().min(1).max(131_072).optional().describe('For Text (at most 255), LongTextArea, Html and EncryptedText (at most 175). Left out: the usual one.'),
      decimals: z.int().min(0).max(8).optional().describe('For Number, Currency and Percent. Left out: 2 for money, 0 for others.'),
      number_format: z.string().max(30).optional().describe('For AutoNumber: J-{0000}.'),
      formula: z.string().max(5000).optional().describe('For Formula: Price__c * Hours__c.'),
      formula_result: z.enum(['Text', 'Number', 'Currency', 'Percent', 'Date', 'DateTime', 'Time', 'Checkbox']).optional().describe('For Formula: what comes out.'),
      summary: z.strictObject({
        through: z.string().describe('The lookup on the other object that leads here: Visit__c.Job__c.'), how: z.enum(['count', 'sum', 'min', 'max']), field: z.string().optional().describe('The field of the other object, for all but count.'), only_when: z.array(FILTER).optional(),
      }).optional().describe('For Summary.'),
      on_page: z.boolean().default(true).describe('Puts it on the record page.'),
    },
    run: async (given, { program }) => {
      const { object, label: title, type, on_page, looks_up_to } = given;
      const name = customName(given.name, title);
      const [layout, about] = await Promise.all([on_page ? layoutName(program, object) : null, describe(program, object)]);
      // A second lookup to the same object needs a list of its own on the other record.
      const again = type === 'Lookup' && about.fields.some((f) => f.custom && f.type === 'reference' && f.referenceTo?.includes(looks_up_to ?? ''));
      const body = fieldBody({ ...given, ...(again && { list_name: `${about.labelPlural} ${title}` }) }, about.labelPlural);
      const related = type === 'Lookup' ? await layoutName(program, looks_up_to!) : null;
      await program.call('POST', `/builder/fields/${seg(object)}`, { name, label: title, body, addToLayouts: layout ? [layout] : [], addRelatedListTo: related ? [related] : [] });
      const field = (await describe(program, object)).fields.find((f) => f.name === name);
      if (!field) throw new PlainError(`The field "${title}" was saved but can't be read back. Look at ${object} with describe_object.`);
      const out = given.formula !== undefined && /\/\/|HYPERLINK/i.test(given.formula) ? tellThem(await getDesign(program, 'field', `${object}.${name}`)) : '';
      return { say: `The field "${title}" is there${layout ? ', on the page too' : ''}${related ? `, and ${looks_up_to} shows a list of its ${about.labelPlural}` : ''}.${out}`, data: { object, field: fieldLine(field) } };
    },
  }),
  tool({
    name: 'check_design', title: 'Check without saving', marks: LOOKS, builds: true,
    description: 'Says what is wrong with a page, automation, report, dashboard, list or any other design, without saving it. Or checks one formula: give object, formula and formula_result in place of kind, name, label and body. Check before each save, and correct what it says yourself.',
    input: {
      kind: z.enum(KINDS).optional(), name: z.string().optional().describe('The API name, also of a design that is new.'), label: z.string().optional(), body: bodyInput.optional(),
      object: z.string().optional().describe('For a formula: the object it is on.'), formula: z.string().max(20_000).optional(), formula_result: z.enum(['Text', 'Number', 'Currency', 'Percent', 'Date', 'DateTime', 'Time', 'Checkbox']).optional().describe('What has to come out. A rule that refuses a record gives Checkbox.'),
    },
    run: async ({ kind, name, label: title, body, object, formula, formula_result }, { program }) => {
      if (formula !== undefined) {
        need(object, '"object" is missing: it says whose fields the formula can use.');
        const { ok, message } = await program.call<{ readonly ok: boolean; readonly message: string }>('POST', '/builder/formula/check', { object, source: formula, resultType: RESULTS[formula_result ?? 'Text'] });
        return { say: ok ? 'The formula is right.' : `The formula is wrong. ${message}` };
      }
      need(kind, 'Give kind, name, label and body, or object and formula.');
      need(name, '"name" is missing.');
      need(body, '"body" is missing.');
      const problems = await problemsOf(program, kind!, name!, title ?? name!, body as JsonObject);
      const wrong = problems.filter((p) => p.severity === 'error');
      if (problems.length === 0) return { say: 'Nothing is wrong. It can be saved.' };
      return { say: wrong.length ? 'This has to be corrected:' : 'It can be saved. Have a look at this first:', data: { problems: problems.map((p) => ({ ...(p.severity === 'warning' && { only_a_warning: true }), says: p.message, ...(p.at && { at: p.at }) })) } };
    },
  }),
  tool({
    name: 'save_design', title: 'Save a design', marks: MAKES, builds: true,
    description: 'Saves one design of any kind but a new object, field or app (those have tools of their own): layouts, lists, pages, automations, reports, dashboards, buttons, rules, texts and more. The answer says whether it is in use now or needs activate_design. It keeps every earlier version, so you can go back to it. A change of a field that takes values, formatting or the addresses of links out of records, or gives records a number, waits for the person\'s yes: the answer says so.',
    input: {
      kind: z.enum(KINDS), name: z.string().min(1).describe('The API name. get_examples says how it is put together.'),
      label: z.string().trim().min(1).max(255).optional().describe('What the person sees. Needed for a new one. For one that is there: the label it gets, or left out to keep it.'),
      body: bodyInput,
      version: z.int().min(1).optional().describe('To change one that is there: the version that get_design gave. Left out: a new one is made.'),
      summary: z.string().max(500).optional().describe('What changed, in one plain sentence. The person reads it in the history.'),
    },
    run: async ({ kind, name, label: given, body: sent, version, summary }, { program }) => {
      const body = sent as JsonObject;
      if (version === undefined && (kind === 'object' || kind === 'field')) throw new PlainError(`Make a new ${kind} with create_${kind}. To change one that is there, read it with get_design and give its version.`);
      if (version === undefined) need(given, '"label" is missing: a new design needs the words that the person sees.');
      const title = given ?? (await getDesign(program, kind, name)).label;
      // An automation may be saved with mistakes: it can't be switched on with them.
      const lost = await lostNames(program, kind, name, body);
      refuse(lost, lost[0]!);
      if (kind === 'dashboard') {
        const { problems } = await program.call<{ readonly problems: readonly Problem[] }>('POST', '/builder/reports/validate', { kind, body });
        const wrong = problems.filter((p) => p.severity === 'error').map(line);
        refuse(wrong, wrong[0]!);
      }
      const more = { label: title, body, ...(summary && { summary }) };
      const { problems } = await (version === undefined
        ? program.call<{ readonly problems: readonly Problem[] }>('POST', '/builder/designs', { kind, name, baseVersion: null, ...more })
        : program.call<{ readonly problems: readonly Problem[] }>('PUT', designPath(kind, name), { baseVersion: version, ...more })).catch(async (error: unknown) => { throw await plainer(program, kind, name, body, error, version !== undefined); });
      const design = await getDesign(program, kind, name);
      const inUse = design.activeVersion === design.version;
      const wrong = problems.filter((p) => p.severity === 'error');
      return {
        say: [
          `"${design.label}" is saved as version ${design.version}.`,
          ...(kind === 'button' && typeof body['url'] === 'string' ? [`It opens this address: ${body['url']} Tell the person where it leads, and which values of the record go along.`] : [tellThem(design).trim()].filter(Boolean)),
          inUse ? await waitsFor(program, design) ?? 'It is in use now.' : wrong.length > 0 ? 'It can\'t be switched on before the problems are corrected.' : kind === 'flow' ? FLOW_ON : 'It is not in use yet. Switch it on with activate_design.',
        ].join(' '),
        data: { kind, name: design.name, version: design.version, state: stateOf(design), link: await linkOf(program, design), ...(problems.length > 0 && { problems: problems.map(line) }) },
      };
    },
  }),
  tool({
    name: 'activate_design', title: 'Switch on or off', marks: SETS, builds: true,
    description: 'Switches on a page or an automation that was saved, or switches it off. For a record page or the first page of an app, say which app uses it. Everything else is in use as soon as it is saved. An automation that deletes records, that changes records other than the one that started it, or that a schedule starts and that writes anything, is switched on by the person: the answer gives the link for them.',
    input: {
      kind: z.enum(KINDS), name: z.string().min(1).describe('The API name.'), on: z.boolean().default(true).describe('False switches it off. The design stays.'), version: z.int().min(1).optional().describe('Left out: the newest.'),
      app: z.string().optional().describe('For a record page or first page: the API name of the app that uses it.'), in_every_app: z.boolean().default(false).describe('For a record page: every app without a page of its own uses it.'),
    },
    run: async ({ kind, name, on, version, app, in_every_app }, { program }) => {
      const before = await getDesign(program, kind, name);
      if ((app || in_every_app) && kind !== 'page') throw new PlainError('Only a page is used by an app. Leave out "app" and "in_every_app".');
      if (app) await getDesign(program, 'app', app);
      const assignment = app ? { app, role: null } : in_every_app ? { app: null, role: null } : undefined;
      await program.call('POST', designPath(kind, name, '/activate'), on ? { version: version ?? before.version, ...(assignment && { assignment }) } : { version: null }).catch(async (error: unknown) => { throw await forThePerson(program, before, error, 'Nothing was switched on or off. Tell the person in plain words what it will do'); });
      const design = await getDesign(program, kind, name);
      if (!on) return { say: `"${design.label}" is switched off.`, data: { kind, name, state: stateOf(design) } };
      const needsTab = kind === 'page' && design.body['type'] === 'AppPage';
      return {
        say: `"${design.label}" is in use now${app ? `, in the app ${app}` : in_every_app ? ', in every app' : ''}.${needsTab ? ' It shows once it has a tab: save a design of the kind tab with this page, and add that tab to the app.' : ''}`,
        data: { kind, name, state: stateOf(design), link: await linkOf(program, design) },
      };
    },
  }),
  tool({
    name: 'test_automation', title: 'Try an automation', marks: LOOKS, builds: true,
    description: 'Runs an automation on a made-up record and shows each step. Everything it does is undone, and nothing stays. It works before the automation is switched on. For a path that runs some days later, give the name of the path. It sees none of the records that are there: lookups of the made-up record stay empty, and Get Records finds only what the run itself made.',
    input: {
      name: z.string().min(1).describe('The API name of the automation.'),
      record: z.record(z.string(), z.unknown()).optional().describe('The values of the made-up record that starts it: {"Name": "Test", "Status__c": "Sent"}.'),
      path: z.string().optional().describe('The name of a scheduled path, to try what happens later.'),
      inputs: z.record(z.string(), z.unknown()).optional().describe('Values for its input variables, for one that no record starts.'),
      ignore_conditions: z.boolean().default(false).describe('Runs it even when the record doesn\'t meet its conditions.'),
    },
    run: async ({ name, record, path, inputs, ignore_conditions }, { program }) => {
      // Without a version the program takes the one that is switched on.
      const flow = await getDesign(program, 'flow', name);
      const { result, screens } = await program.call<{ readonly result?: DebugResult; readonly screens?: unknown }>('POST', '/builder/flows/debug', { name, version: flow.version, ...(record && { record: { values: record } }), ...(path && { path }), ...(inputs && { inputs }), skipEntryConditions: ignore_conditions });
      if (!result) return { say: 'This automation asks the person questions. It begins with this screen. Let the person try the rest themselves.', data: screens };
      const later = ((flow.body['start'] as { readonly scheduledPaths?: readonly { readonly name: string }[] } | undefined)?.scheduledPaths ?? []).map((p) => p.name);
      const unsaved = result.trace.flatMap((t) => t.lines).find((l) => l.startsWith(NOT_SAVED))?.slice(NOT_SAVED.length).trim();
      return {
        say: [
          ...(unsaved === undefined ? [] : [`The made-up record could not be saved (${unsaved}), so the automation ran without it, and its values and lookups were empty in every step. Give the missing values in "record" and try again. A lookup needs the id of a record that is there, so with a required lookup this can only be tried once the person allows records, or by the person.`]),
          result.status === 'finished' ? `It ran to its end${unsaved === undefined ? '' : ', but that says little without the record'}. Everything was undone.` : `It stopped: ${result.message ?? result.status}. Everything was undone.`,
          ...(result.trace.length <= 1 && !path && later.length > 0 ? [`Nothing happens at once. Try what happens later with path: ${later.join(' or ')}.`] : []),
          ...(flow.activeVersion === flow.version ? [] : ['It is not switched on yet.']),
        ].join(' '),
        data: { steps: result.trace.map((t) => ({ step: t.label, kind: t.kind, did: t.lines })) },
      };
    },
  }),
];

/** How the program begins the line of a made-up record that it could not save. */
const NOT_SAVED = SAID.recordNotSaved;

/** What a design that is saved still waits for before the person sees it. Null: it shows now. */
async function waitsFor(program: Program, { kind, name }: DesignView): Promise<string | null> {
  const [object = '', part = ''] = name.split('.');
  const text = (value: unknown): string => JSON.stringify(value);
  if (kind === 'compactLayout') {
    const used = (await getDesign(program, 'object', object)).body['compactLayoutAssignment'] === part;
    return used ? null : `It shows at the top of a record once the object names it: read the object ${object} with get_design, set compactLayoutAssignment to "${part}" and save it.`;
  }
  if (kind === 'path') {
    const pages = (await listDesigns(program, 'page')).filter((p) => p.body['sobjectType'] === object && p.activeVersion !== null);
    return pages.some((p) => text(p.body).includes('runtime_sales_pathassistant:pathAssistant')) ? null
      : `It shows once the record page of ${object} has the component runtime_sales_pathassistant:pathAssistant: read the page with get_design, add the component and save it.`;
  }
  if (kind === 'tab') {
    return (await listDesigns(program, 'app')).some((a) => tabsOf(a).includes(name)) ? null : `It shows once an app has "${name}" in its tabs: read the app with get_design, add it and save.`;
  }
  if (kind === 'quickAction' || kind === 'button') {
    const layout = part === '' ? null : (await program.call<{ readonly layout: DesignView | null }>('GET', `/objects/${seg(object)}/layout`)).layout;
    const above = kind === 'button' ? (await listDesigns(program, 'listViewButtons')).filter((b) => b.name === object || b.body['object'] === object) : [];
    if (layout === null || [layout, ...above].some((d) => text(d.body).includes(`"${part}"`) || text(d.body).includes(`"${name}"`))) return null;
    return kind === 'quickAction'
      ? `It shows on a record once the layout names it: read the layout ${layout.name} with get_design, add {"actionName": "${part}", "actionType": "QuickAction"} to platformActionList and save it.`
      : `It shows once the layout names it: on a record, read the layout ${layout.name} with get_design and add "${part}" to customButtons; above a list, save a design of the kind listViewButtons. get_examples shows both.`;
  }
  return null;
}

/** What the program refuses in words made for a person at the screen, said for an AI. */
async function plainer(program: Program, kind: Kind, name: string, body: JsonObject, error: unknown, isThere: boolean): Promise<unknown> {
  if (!(error instanceof PlainError)) return error;
  const [first = '', ...rest] = error.message.split(AI_CANT);
  if (rest.length > 0) {
    return new PlainError(`${first.trim()} Nothing was saved. An AI program can't make a change that loses values. Ask the person to make it in the App Builder: ${await linkOf(program, { kind, name, body })}`.trim(), error.status);
  }
  if (error.message.includes(STALE)) return new PlainError(error.message.replace(STALE, 'Read it again with get_design and send your change with its version.'), error.status, error.problems.filter((p) => p !== error.message));
  return forThePerson(program, isThere ? { kind, name, body } : null, error, NOT_KEPT);
}
const { aiCant: AI_CANT, stale: STALE } = SAID;

interface DebugResult {
  readonly status: string;
  readonly message: string | null;
  readonly trace: readonly { readonly label: string; readonly kind: string; readonly lines: readonly string[] }[];
}

const RESULTS = { Text: 'string', Number: 'double', Currency: 'currency', Percent: 'percent', Date: 'date', DateTime: 'datetime', Time: 'time', Checkbox: 'boolean' } as const;

interface FieldInput {
  readonly label: string;
  readonly type: string;
  readonly help_text?: string | undefined;
  readonly required: boolean;
  readonly unique: boolean;
  readonly default_value?: string | undefined;
  readonly values?: readonly string[] | undefined;
  readonly looks_up_to?: string | undefined;
  /** The name of the list on the other record, when the usual one is taken. */
  readonly list_name?: string | undefined;
  readonly when_deleted: 'empty_it' | 'refuse' | 'delete_too';
  readonly length?: number | undefined;
  readonly decimals?: number | undefined;
  readonly number_format?: string | undefined;
  readonly formula?: string | undefined;
  readonly formula_result?: string | undefined;
  readonly summary?: { readonly through: string; readonly how: string; readonly field?: string | undefined; readonly only_when?: readonly { readonly field: string; readonly operation: string; readonly value: string }[] | undefined } | undefined;
}

const DELETED = { empty_it: 'SetNull', refuse: 'Restrict', delete_too: 'Cascade' } as const;
const NEVER_REQUIRED = ['AutoNumber', 'Formula', 'Summary', 'Checkbox', 'LongTextArea', 'Html', 'MultiselectPicklist'];

/** The body of a field design, the way the App Builder writes it. */
export function fieldBody(f: FieldInput, several: string): JsonObject {
  const only = (types: readonly string[], value: unknown, what: string): void => {
    if (value !== undefined && !types.includes(f.type)) throw new PlainError(`"${what}" is only for ${types.join(', ')}. Leave it out for ${f.type}.`);
  };
  only(['Picklist', 'MultiselectPicklist'], f.values, 'values');
  only(['Lookup'], f.looks_up_to, 'looks_up_to');
  only(['Formula'], f.formula, 'formula');
  only(['Summary'], f.summary, 'summary');
  only(['AutoNumber'], f.number_format, 'number_format');
  only(['Text', 'LongTextArea', 'Html', 'EncryptedText'], f.length, 'length');
  only(['Number', 'Currency', 'Percent', 'Formula'], f.decimals, 'decimals');
  if (f.required && NEVER_REQUIRED.includes(f.type)) throw new PlainError(`A field of the type ${f.type} can't be required. Leave "required" out.`);
  const words = { label: f.label, ...(f.help_text && { inlineHelpText: f.help_text }) };
  const flags = { ...(f.required && { required: true }), ...(f.unique && { unique: true, ...(f.type === 'Text' && { caseSensitive: false }) }) };
  const numbers = (type: string): JsonObject => { const scale = f.decimals ?? (type === 'Currency' ? 2 : 0); return { precision: 18, scale }; };
  const typed = ['Text', 'TextArea', 'Email', 'Phone', 'Url'].includes(f.type);
  const start: JsonObject = f.default_value === undefined ? {} : { defaultValue: typed ? `"${f.default_value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"` : f.default_value };
  switch (f.type) {
    case 'Picklist':
    case 'MultiselectPicklist': {
      if (!f.values?.length) throw new PlainError('"values" is missing: a picklist needs its values in their order.');
      if (f.default_value !== undefined && !f.values.includes(f.default_value)) throw new PlainError(`"default_value" has to be one of the values: ${f.values.join(', ')}.`);
      const value = f.values.map((v) => ({ valueName: v, label: v, default: v === f.default_value }));
      return { ...words, type: f.type, ...flags, ...(f.type === 'MultiselectPicklist' && { visibleLines: 4 }), valueSet: { restricted: true, valueSetDefinition: { sorted: false, value } } };
    }
    case 'Lookup':
      need(f.looks_up_to, '"looks_up_to" is missing: it says which object the field leads to, such as Contact.');
      if (f.required && f.when_deleted === 'empty_it') throw new PlainError('A required lookup can\'t be emptied when the other record is deleted. Set "when_deleted" to "refuse" or "delete_too".');
      return { ...words, type: 'Lookup', ...flags, referenceTo: f.looks_up_to!, relationshipName: apiName(f.list_name ?? several), deleteConstraint: DELETED[f.when_deleted] };
    case 'Formula':
      need(f.formula, '"formula" is missing.');
      need(f.formula_result, '"formula_result" is missing: it says what comes out, such as Currency.');
      return { ...words, type: f.formula_result!, formula: f.formula!, formulaTreatBlanksAs: 'BlankAsZero', ...(['Number', 'Currency', 'Percent'].includes(f.formula_result!) && numbers(f.formula_result!)) };
    case 'Summary': {
      const s = f.summary;
      if (!s) throw new PlainError('"summary" is missing: it says which records to count or add up.');
      if (s.how !== 'count') need(s.field, `"summary.field" is missing: it says which field to take the ${s.how} of.`);
      return { ...words, type: 'Summary', summaryForeignKey: s.through, summaryOperation: s.how, ...(s.field && s.how !== 'count' && { summarizedField: s.field }), ...(s.only_when?.length && { summaryFilterItems: s.only_when.map((w) => ({ ...w })) }) };
    }
    case 'AutoNumber':
      return { ...words, type: 'AutoNumber', displayFormat: f.number_format ?? '{0000}', startingNumber: 1 };
    case 'Checkbox':
      return { ...words, type: 'Checkbox', defaultValue: f.default_value === 'true' ? 'true' : 'false' };
    case 'Number':
    case 'Currency':
    case 'Percent':
      return { ...words, type: f.type, ...flags, ...numbers(f.type), ...start };
    case 'Text':
      return { ...words, type: 'Text', ...flags, length: f.length ?? 255, ...start };
    case 'LongTextArea':
    case 'Html':
      return { ...words, type: f.type, length: Math.max(f.length ?? 32_768, 256), visibleLines: f.type === 'Html' ? 25 : 3 };
    case 'EncryptedText':
      return { ...words, type: 'EncryptedText', ...flags, length: f.length ?? 175, maskType: 'all', maskChar: 'asterisk' };
    case 'Location':
      return { ...words, type: 'Location', ...flags, scale: 6 };
    default:
      return { ...words, type: f.type, ...flags, ...start };
  }
}

