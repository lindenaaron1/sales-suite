// A made-up landscaping company talks with an AI that follows get_started. The person answers in short, vague words; each part shows what the AI then does with the tools.
import type { Ai } from './ai.ts';

export const PLAN = `Business: Green Example Landscaping looks after gardens, with two crews.
Customers: mostly people, some companies. Written on paper until now.
Agreed: a list of properties with address, phone number and gate code; a list of jobs with the property, the price, the visit date and the step (Estimate, Scheduled, Done, Paid); a reminder three days after an estimate; every week the money per step.
Built: nothing yet.
Still to do: properties, jobs, the app, the reminder, the numbers.`;

export const planAfter = (built: string, todo: string): string => PLAN.replace('Built: nothing yet.', `Built: ${built}.`).replace(/Still to do: .*/, `Still to do: ${todo}.`);

/** "What do you keep track of?" "Um, the yards I guess. Address and so on." */
export async function buildProperties(ai: Ai): Promise<string> {
  const { data } = await ai.ok('create_object', { label: 'Property', plural_label: 'Properties', icon: 'house' });
  const object = data.name as string;
  const field = (input: Record<string, unknown>) => ai.ok('create_field', { object, ...input });
  await field({ label: 'Customer', type: 'Lookup', looks_up_to: 'Contact' });
  await field({ label: 'Address', type: 'TextArea' });
  await field({ label: 'Gate Code', type: 'Text', length: 20 });
  await field({ label: 'Phone', type: 'Phone' });
  const list = (await ai.ok('get_design', { kind: 'listView', name: `${object}.All` })).data;
  await ai.ok('save_design', { kind: 'listView', name: `${object}.All`, version: list.version, body: { ...list.body, columns: ['Name', 'Customer__r.Name', 'Address__c', 'Phone__c'] } });
  await ai.ok('create_app', { label: 'Landscaping', icon: 'home', color: '#2E844A', tabs: [object, 'contacts', 'tasks'] });
  return object;
}

/** "Put the phone number at the top." */
export async function phoneToTheTop(ai: Ai, object: string): Promise<void> {
  await ai.ok('save_design', { kind: 'compactLayout', name: `${object}.Highlights`, label: 'Highlights', body: { label: 'Highlights', fields: ['Name', 'Phone__c', 'Address__c'] } });
  const design = (await ai.ok('get_design', { kind: 'object', name: object })).data;
  await ai.ok('save_design', { kind: 'object', name: object, version: design.version, body: { ...design.body, compactLayoutAssignment: 'Highlights' }, summary: 'The phone number stands at the top' });
  const layout = (await ai.ok('get_design', { kind: 'layout', name: (await ai.ok('describe_object', { object })).data.layout })).data;
  const items = (layout.body.layoutSections[0].layoutColumns[0].layoutItems as readonly { readonly field?: string }[]);
  const phone = (layout.body.layoutSections as readonly any[]).flatMap((s) => s.layoutColumns).flatMap((c: any) => c.layoutItems).find((i: any) => i.field === 'Phone__c');
  const sections = (layout.body.layoutSections as readonly any[]).map((s, at) => ({
    ...s, layoutColumns: s.layoutColumns.map((c: any, column: number) => ({ ...c, layoutItems: at === 0 && column === 0 ? [phone, ...items.filter((i) => i !== phone)] : c.layoutItems.filter((i: any) => i !== phone) })),
  }));
  await ai.ok('save_design', { kind: 'layout', name: layout.name, version: layout.version, body: { ...layout.body, layoutSections: sections }, summary: 'The phone number comes first' });
}

/** In a new chat: "Go on where we stopped." */
export async function buildJobs(ai: Ai, property: string): Promise<string> {
  const { data } = await ai.ok('create_object', { label: 'Job', plural_label: 'Jobs', icon: 'wrench' });
  const object = data.name as string;
  const field = (input: Record<string, unknown>) => ai.ok('create_field', { object, ...input });
  await field({ label: 'Property', type: 'Lookup', looks_up_to: property });
  await field({ label: 'Step', type: 'Picklist', values: ['Estimate', 'Scheduled', 'Done', 'Paid'], default_value: 'Estimate' });
  await field({ label: 'Price', type: 'Currency' });
  await field({ label: 'Visit Date', type: 'Date' });
  const app = (await ai.ok('get_design', { kind: 'app', name: 'Landscaping' })).data;
  await ai.ok('save_design', { kind: 'app', name: 'Landscaping', version: app.version, body: { ...app.body, tabs: [property, object, ...app.body.tabs.slice(1), 'standard-report'] } });

  const [, later] = (await ai.ok('get_examples', { kind: 'flow' })).data.examples;
  const reminder = {
    ...later.body, label: 'Estimate reminder',
    start: { ...later.body.start, object, ...(later.body.start.filters && { filters: [{ field: 'Step__c', operator: 'EqualTo', value: { stringValue: 'Estimate' } }] }) },
    ...(later.body.decisions && { decisions: JSON.parse(JSON.stringify(later.body.decisions).replaceAll('$Record.Status', '$Record.Step__c').replaceAll('"stringValue":"New"', '"stringValue":"Estimate"')) }),
    recordCreates: later.body.recordCreates.map((c: any) => ({ ...c, inputAssignments: c.inputAssignments.map((a: any) => (a.field === 'Subject' ? { field: 'Subject', value: { stringValue: 'Ask about the estimate' } } : a.field === 'WhoId' ? { ...a, field: 'WhatId' } : a)) })),
  };
  await ai.ok('save_design', { kind: 'flow', name: 'Estimate_Reminder', label: 'Estimate reminder', body: reminder });
  await ai.ok('activate_design', { kind: 'flow', name: 'Estimate_Reminder' });
  await ai.ok('save_design', {
    kind: 'report', name: 'Money_per_Step', label: 'Money per step',
    body: { name: 'Money per step', format: 'Summary', reportType: object, scope: 'organization', columns: [{ field: 'Name' }, { field: 'Price__c', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Step__c', sortOrder: 'Asc' }], showDetails: true, showGrandTotal: true, showSubTotals: true },
  });
  return object;
}
