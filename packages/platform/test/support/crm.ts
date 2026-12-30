import type { JsonObject, RecordValues } from '../../src/contracts.js';
import type { SeedDesign } from '../../src/design-store/index.js';

export function object(name: string, label: string, body: JsonObject): SeedDesign {
  return { kind: 'object', name, label, body: { label, pluralLabel: `${label}s`, ...body } };
}

export function field(name: string, label: string, body: JsonObject): SeedDesign {
  return { kind: 'field', name, label, body: { label, ...body } };
}

export function picklist(values: readonly string[], options: { readonly start?: string; readonly restricted?: boolean } = {}): JsonObject {
  return {
    restricted: options.restricted ?? false,
    valueSetDefinition: { sorted: false, value: values.map((v) => ({ valueName: v, label: v, default: v === options.start, isActive: true })) },
  };
}

const text = (length: number, more: JsonObject = {}): JsonObject => ({ type: 'Text', length, ...more });
const number = (precision: number, scale: number, more: JsonObject = {}): JsonObject => ({ type: 'Number', precision, scale, ...more });
const formula = (type: string, source: string, more: JsonObject = {}): JsonObject => ({ type, formula: source, formulaTreatBlanksAs: 'BlankAsBlank', ...more });

/** A small made-up CRM with one of everything the engines treat differently. */
export const CRM: readonly SeedDesign[] = [
  object('User', 'User', { keyPrefix: '005', nameField: { name: 'Name', label: 'Full Name', type: 'PersonName' } }),
  field('User.FirstName', 'First Name', text(40)),
  field('User.LastName', 'Last Name', text(80, { required: true })),
  field('User.Email', 'Email', { type: 'Email' }),
  field('User.Home_Cities__c', 'Home cities', text(255)),

  object('Account', 'Account', { keyPrefix: '001', nameField: { label: 'Account Name', type: 'Text', length: 255 } }),
  field('Account.Total_Won__c', 'Total Won', { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'sum', summarizedField: 'Opportunity.Amount', summaryFilterItems: [{ field: 'Opportunity.IsWon', operation: 'equals', value: 'True' }] }),
  field('Account.Opportunity_Count__c', 'Opportunities', { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'count' }),

  object('Zone__c', 'Zone', { keyPrefix: 'a01', nameField: { label: 'Zone Name', type: 'Text' } }),
  field('Zone__c.Allowed__c', 'Allowed', { type: 'Checkbox', defaultValue: 'false' }),
  field('Zone__c.Offset__c', 'Offset', number(3, 1)),
  field('Zone__c.Next_Offset__c', 'Next Offset', formula('Number', 'Offset__c + 1', { precision: 18, scale: 1 })),

  object('Lead', 'Lead', { keyPrefix: '00Q', enableHistory: true, nameField: { name: 'Name', label: 'Full Name', type: 'PersonName' } }),
  field('Lead.FirstName', 'First Name', text(40)),
  field('Lead.LastName', 'Last Name', text(80, { required: true })),
  field('Lead.Company', 'Company', text(255, { required: true, trackHistory: true })),
  field('Lead.Phone', 'Phone', { type: 'Phone' }),
  field('Lead.Email', 'Email', { type: 'Email' }),
  field('Lead.Website', 'Website', { type: 'Url' }),
  field('Lead.Street', 'Street', { type: 'TextArea' }),
  field('Lead.City', 'City', text(40)),
  field('Lead.State', 'State/Province', text(80)),
  field('Lead.PostalCode', 'Zip/Postal Code', text(20)),
  field('Lead.Country', 'Country', text(80)),
  field('Lead.Address', 'Address', { type: 'Address' }),
  field('Lead.Status', 'Lead Status', { type: 'Picklist', required: true, trackHistory: true, valueSet: picklist(['New', 'Contacted', 'Visit planned', 'Won', 'STOP'], { start: 'New' }) }),
  field('Lead.DoNotCall', 'Do Not Call', { type: 'Checkbox', defaultValue: 'false', trackHistory: true }),
  field('Lead.IsConverted', 'Converted', { type: 'Checkbox', defaultValue: 'false', createable: false, updateable: false }),
  field('Lead.Ref__c', 'Ref', text(10, { unique: true, externalId: true })),
  field('Lead.Deal_Size__c', 'Deal Size', { type: 'Currency', precision: 14, scale: 0 }),
  field('Lead.Fee__c', 'Fee', { type: 'Currency', precision: 12, scale: 2 }),
  field('Lead.Attempts__c', 'Attempts', number(4, 0, { defaultValue: '0' })),
  field('Lead.Reasons__c', 'Reasons', { type: 'MultiselectPicklist', valueSet: picklist(['Faster Service', 'Lower Price', 'Late Delivery', 'Other']) }),
  field('Lead.Last_Result__c', 'Last Result', { type: 'Picklist', valueSet: picklist(['Not there / left word', 'Spoken to', 'Spoken to, wants no calls (end)'], { restricted: true }) }),
  field('Lead.Visit_At__c', 'Visit At', { type: 'DateTime' }),
  field('Lead.Retry_After__c', 'Retry After', { type: 'Date' }),
  field('Lead.Notes__c', 'Notes', { type: 'LongTextArea', length: 32768, trackHistory: true }),
  field('Lead.Zone__c', 'Zone', { type: 'Lookup', referenceTo: 'Zone__c', relationshipName: 'Leads' }),
  field('Lead.Assigned_To__c', 'Assigned To', { type: 'Lookup', referenceTo: 'User' }),
  field('Lead.Allowed_Area__c', 'Allowed Area', formula('Checkbox', 'AND(NOT(ISBLANK(Zone__c)), Zone__r.Allowed__c)')),
  field('Lead.Reason_Count__c', 'Reason Count', formula('Number', 'IF(INCLUDES(Reasons__c,"Faster Service"),1,0)+IF(INCLUDES(Reasons__c,"Lower Price"),1,0)+IF(INCLUDES(Reasons__c,"Late Delivery"),1,0)', { precision: 18, scale: 0 })),
  field('Lead.Priority__c', 'Priority', formula('Number', 'Reason_Count__c*1000 + BLANKVALUE(Fee__c,0)', { precision: 18, scale: 2 })),
  field('Lead.Near_Home__c', 'Near Home', formula('Checkbox', 'OR(ISBLANK($User.Home_Cities__c), CONTAINS(","&UPPER(SUBSTITUTE($User.Home_Cities__c," ",""))&",", ","&UPPER(SUBSTITUTE(City," ",""))&","))')),
  field('Lead.Zone_Next__c', 'Zone Next', formula('Number', 'Zone__r.Next_Offset__c', { precision: 18, scale: 1 })),
  { kind: 'validationRule', name: 'Lead.Wants_No_Calls', label: 'Wants_No_Calls', body: { active: true, errorConditionFormula: 'AND(PRIORVALUE(DoNotCall), NOT(DoNotCall))', errorMessage: 'Do Not Call stays on.', errorDisplayField: 'DoNotCall' } },
  { kind: 'validationRule', name: 'Lead.Visit_Needs_Date', label: 'Visit_Needs_Date', body: { active: true, errorConditionFormula: 'AND(ISPICKVAL(Status, "Visit planned"), ISBLANK(Visit_At__c))', errorMessage: 'Pick a date and time for the visit.', errorDisplayField: 'Visit_At__c' } },
  { kind: 'layout', name: 'Lead.Lead Layout', label: 'Lead Layout', body: { layoutSections: [{ label: 'Who', layoutColumns: [{ layoutItems: [{ field: 'Company', behavior: 'Required' }, { field: 'Ref__c', behavior: 'Edit' }] }, { layoutItems: [{ field: 'Phone', behavior: 'Edit' }] }] }], relatedLists: [] } },

  object('Opportunity', 'Opportunity', { keyPrefix: '006', nameField: { label: 'Opportunity Name', type: 'Text', length: 120 } }),
  field('Opportunity.AccountId', 'Account Name', { type: 'Lookup', referenceTo: 'Account', deleteConstraint: 'Cascade' }),
  field('Opportunity.Amount', 'Amount', { type: 'Currency', precision: 18, scale: 2 }),
  field('Opportunity.CloseDate', 'Close Date', { type: 'Date' }),
  field('Opportunity.IsWon', 'Won', { type: 'Checkbox', createable: false, updateable: false }),
  field('Opportunity.IsClosed', 'Closed', { type: 'Checkbox', createable: false, updateable: false }),
  field('Opportunity.Probability', 'Probability (%)', { type: 'Percent', precision: 3, scale: 0 }),
  field('Opportunity.StageName', 'Stage', { type: 'Picklist', required: true, valueSet: { restricted: false, valueSetDefinition: { value: [
    { valueName: 'Contacted', label: 'Contacted', default: true, closed: false, won: false, probability: 10 },
    { valueName: 'Closed Won', label: 'Closed Won', closed: true, won: true, probability: 100 },
    { valueName: 'Closed Lost', label: 'Closed Lost', closed: true, won: false, probability: 0 },
  ] } } }),
  field('Opportunity.Lead__c', 'Lead', { type: 'Lookup', referenceTo: 'Lead' }),

  object('Task', 'Task', { keyPrefix: '00T', nameField: { name: 'Subject', label: 'Subject', type: 'Text', length: 255, required: false } }),
  field('Task.WhoId', 'Name', { type: 'Lookup', referenceTo: ['Lead'], relationshipName: 'Who' }),
  field('Task.WhatId', 'Related To', { type: 'Lookup', referenceTo: ['Account', 'Opportunity'], relationshipName: 'What' }),
  field('Task.Status', 'Status', { type: 'Picklist', required: true, valueSet: picklist(['Not Started', 'Completed'], { start: 'Not Started' }) }),
  field('Task.IsClosed', 'Closed', { type: 'Checkbox', createable: false, updateable: false }),
  field('Task.CompletedDateTime', 'Completed Date/Time', { type: 'DateTime', createable: false, updateable: false }),
  field('Task.ActivityDate', 'Due Date Only', { type: 'Date' }),
];

export function lead(company: string, values: RecordValues = {}): RecordValues {
  return { LastName: 'Tester', Company: company, ...values };
}
