import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inDatabase, type Program } from './server';

// Made-up people and companies for the browser tests. Nothing of this is part of the program.

type Values = Readonly<Record<string, string | number | boolean | null>>;

/** `YYYY-MM-DD` so many days from today, by the clock of this computer. */
export function day(from: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + from);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const at = (from: number, hour: number, minute = 0): string => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + from, hour, minute).toISOString();
};

export const LEADS: readonly Values[] = [
  { FirstName: 'Nora', LastName: 'Field', Company: 'Field Bakery', Title: 'Owner', Phone: '555-0111', Email: 'nora@bakery.example.com', Website: 'https://bakery.example.com', Street: '12 Mill Road', City: 'Springfield', State: 'Oregon', PostalCode: '97477', LeadSource: 'Website', Status: 'New', Rating: 'Hot', Industry: 'Food & Beverage', NumberOfEmployees: 24, AnnualRevenue: 1_800_000, Description: 'Asked for a call about the ovens.' },
  { FirstName: 'Omar', LastName: 'Reyes', Company: 'Reyes Roofing', Title: 'Manager', Phone: '555-0112', Email: 'omar@roofing.example.com', City: 'Dayton', State: 'Ohio', LeadSource: 'Referral', Status: 'Contacted', Rating: 'Warm', Industry: 'Construction', NumberOfEmployees: 60, AnnualRevenue: 5_200_000 },
  { FirstName: 'Ida', LastName: 'Brook', Company: 'Brook Dental', Title: 'Office Manager', Phone: '555-0113', Email: 'ida@dental.example.com', City: 'Austin', State: 'Texas', LeadSource: 'Event', Status: 'Qualified', Rating: 'Hot', Industry: 'Healthcare', NumberOfEmployees: 15, AnnualRevenue: 2_100_000 },
  { FirstName: 'Paul', LastName: 'Hart', Company: 'Field Bakery', Title: 'Buyer', Phone: '555-0114', City: 'Springfield', State: 'Oregon', LeadSource: 'Phone Inquiry', Status: 'New', Rating: 'Cold', Industry: 'Food & Beverage' },
  { FirstName: 'Mina', LastName: 'Shaw', Company: 'Shaw Printing', Title: 'Director', Phone: '555-0115', Email: 'mina@printing.example.com', City: 'Denver', State: 'Colorado', LeadSource: 'Advertisement', Status: 'Contacted', Rating: 'Cold', Industry: 'Media', NumberOfEmployees: 120 },
  { FirstName: 'Leo', LastName: 'Marsh', Company: 'Marsh Garden Center', Title: 'Owner', Phone: '555-0116', Email: 'leo@garden.example.com', City: 'Boise', State: 'Idaho', LeadSource: 'Partner', Status: 'New', Rating: 'Warm', Industry: 'Retail', NumberOfEmployees: 40 },
  { FirstName: 'Vera', LastName: 'Lind', Company: 'Lind Transport', Phone: '555-0117', City: 'Tampa', State: 'Florida', Status: 'Unqualified', Industry: 'Transportation' },
  { FirstName: 'Sam', LastName: 'Okoro', Company: 'Okoro Software', Title: 'Founder', Phone: '555-0118', Email: 'sam@software.example.com', City: 'Seattle', State: 'Washington', LeadSource: 'Social Media', Status: 'Qualified', Rating: 'Warm', Industry: 'Technology', NumberOfEmployees: 9 },
];
export const ACCOUNTS: readonly Values[] = [
  { Name: 'Harbor Hotels', Type: 'Customer', Phone: '555-0121', Website: 'https://hotels.example.com', Industry: 'Hospitality', NumberOfEmployees: 310, AnnualRevenue: 24_000_000, BillingStreet: '1 Pier Street', BillingCity: 'Portland', BillingState: 'Maine', BillingPostalCode: '04101', Rating: 'Hot' },
  { Name: 'Summit Tools', Type: 'Prospect', Phone: '555-0122', Industry: 'Manufacturing', NumberOfEmployees: 85, AnnualRevenue: 9_500_000, BillingCity: 'Salt Lake City', BillingState: 'Utah' },
  { Name: 'Willow School', Type: 'Customer', Phone: '555-0123', Industry: 'Education', NumberOfEmployees: 140, BillingCity: 'Madison', BillingState: 'Wisconsin' },
];
const CONTACTS: readonly (Values & { readonly of: string })[] = [
  { of: 'Harbor Hotels', FirstName: 'Grace', LastName: 'Moore', Title: 'Purchasing Manager', Phone: '555-0131', Email: 'grace@hotels.example.com' },
  { of: 'Harbor Hotels', FirstName: 'Hugo', LastName: 'Stern', Title: 'Finance Director', Phone: '555-0132', Email: 'hugo@hotels.example.com' },
  { of: 'Summit Tools', FirstName: 'Tara', LastName: 'Quinn', Title: 'Owner', Phone: '555-0133', Email: 'tara@tools.example.com' },
  { of: 'Willow School', FirstName: 'Ben', LastName: 'Carver', Title: 'Principal', Phone: '555-0134', Email: 'ben@school.example.com' },
];
const OPPORTUNITIES: readonly (Values & { readonly of: string; readonly in: number })[] = [
  { of: 'Harbor Hotels', in: 20, Name: 'Harbor Hotels - New linen', StageName: 'Proposal', Amount: 48_000, Type: 'New Business', NextStep: 'Send the second offer', LeadSource: 'Referral' },
  { of: 'Harbor Hotels', in: 45, Name: 'Harbor Hotels - Renewal', StageName: 'Negotiation', Amount: 30_000, Type: 'Renewal' },
  { of: 'Summit Tools', in: 10, Name: 'Summit Tools - Drill press', StageName: 'Prospecting', Amount: 12_500, Type: 'New Business' },
  { of: 'Summit Tools', in: 60, Name: 'Summit Tools - Spare parts', StageName: 'Qualification', Amount: 7_200, Type: 'Existing Business' },
  { of: 'Willow School', in: 0, Name: 'Willow School - Desks', StageName: 'Closed Won', Amount: 21_000, Type: 'New Business' },
  { of: 'Willow School', in: -3, Name: 'Willow School - Bus', StageName: 'Closed Lost', Amount: 90_000, Type: 'New Business' },
];

interface Sample { readonly kind: string; readonly name: string; readonly label: string; readonly body: object; readonly active: boolean; readonly locked?: boolean; readonly lockReason?: string; readonly lockedParts?: readonly object[] }
export const samples = (): readonly Sample[] => {
  const folder = path.resolve(import.meta.dirname, '../samples');
  return readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(folder, f), 'utf8')) as Sample);
};
/** The automations of e2e/samples: bigger ones than the program comes with. */
export async function addSamples(program: Program): Promise<void> {
  for (const { kind, name, label, body, active, locked = false, lockReason = null, lockedParts = [] } of samples()) {
    const { design } = await program.call<{ design: { version: number } }>('POST', '/builder/designs', { kind, name, label, body, baseVersion: null, summary: 'Sample' });
    if (active) await program.call('POST', `/builder/designs/${kind}/${name}/activate`, { version: design.version });
    if (locked || lockedParts.length) await inDatabase(program.installation, 'UPDATE crm_designs SET locked = $3, lock_reason = $4, locked_parts = $5::jsonb WHERE kind = $1 AND name = $2', [kind, name, locked, lockReason, JSON.stringify(lockedParts)]);
  }
}

/** Fills a new installation, so that every page has something to show. */
export async function fill(program: Program): Promise<void> {
  const create = async (object: string, values: Values): Promise<string> => (await program.call<{ id: string }>('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
  await program.call('DELETE', '/sample-data');
  const accounts = new Map<string, string>();
  for (const a of ACCOUNTS) accounts.set(a['Name'] as string, await create('Account', a));
  const contacts = new Map<string, string>();
  for (const { of, ...c } of CONTACTS) contacts.set(c['LastName'] as string, await create('Contact', { ...c, AccountId: accounts.get(of)! }));
  const deals = new Map<string, string>();
  for (const { of, in: days, ...o } of OPPORTUNITIES) deals.set(o['Name'] as string, await create('Opportunity', { ...o, AccountId: accounts.get(of)!, CloseDate: day(days) }));
  const leads = new Map<string, string>();
  for (const l of LEADS) leads.set(l['LastName'] as string, await create('Lead', l));

  await create('Task', { Subject: 'Call Nora about the ovens', WhoId: leads.get('Field')!, ActivityDate: day(0), Status: 'Not Started', Priority: 'High', Type: 'Call' });
  await create('Task', { Subject: 'Send the price list', WhoId: contacts.get('Moore')!, WhatId: deals.get('Harbor Hotels - New linen')!, ActivityDate: day(3), Status: 'In Progress', Priority: 'Normal' });
  await create('Task', { Subject: 'Ask for the floor plan', WhatId: accounts.get('Willow School')!, ActivityDate: day(-2), Status: 'Not Started', Priority: 'Low' });
  await create('Task', { Subject: 'First call', WhoId: leads.get('Reyes')!, ActivityDate: day(-5), Status: 'Completed', Priority: 'Normal', Type: 'Call', Description: 'Wants an offer in spring.' });
  await create('Event', { Subject: 'Visit Harbor Hotels', WhoId: contacts.get('Moore')!, WhatId: accounts.get('Harbor Hotels')!, StartDateTime: at(0, 10), EndDateTime: at(0, 11), Location: '1 Pier Street', Type: 'Meeting' });
  await create('Event', { Subject: 'Demo for Brook Dental', WhoId: leads.get('Brook')!, StartDateTime: at(1, 14), EndDateTime: at(1, 15, 30), Type: 'Demo' });
  const campaign = await create('Campaign', { Name: 'Spring Newsletter', Type: 'Email', Status: 'In Progress', IsActive: true, StartDate: day(-10), EndDate: day(30), BudgetedCost: 1500, ExpectedRevenue: 20_000, NumberSent: 400 });
  await create('Campaign', { Name: 'Trade Fair', Type: 'Event', Status: 'Planned', IsActive: false, StartDate: day(60), EndDate: day(62) });
  await program.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: [leads.get('Field')!, leads.get('Reyes')!], status: 'Sent' });
  await create('Note', { Title: 'What Nora needs', Body: '<p>Two ovens and a <b>mixer</b>.</p>', ParentId: leads.get('Field')! });
  await program.call('POST', `/feed/${leads.get('Field')!}`, { html: '<p>She likes short calls.</p>', type: 'text' });
  await addSamples(program);
}
