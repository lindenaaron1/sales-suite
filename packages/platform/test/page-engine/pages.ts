import { readFileSync } from 'node:fs';
import type { FieldDef, PageBody } from '../../src/contracts.js';
import { readPage, type LayoutBody } from '../../src/page-engine/index.js';

const seed = (kind: string, name: string): unknown => (JSON.parse(readFileSync(new URL(`../../../../apps/sales/seed/${kind}/${name}.json`, import.meta.url), 'utf8')) as { body: unknown }).body;

/** The pages the program starts with. */
export const leadPage = (): PageBody => readPage(seed('page', 'Lead_Record_Page'));
export const opportunityPage = (): PageBody => readPage(seed('page', 'Opportunity_Record_Page'));
export const homePage = (): PageBody => readPage(seed('page', 'Sales_Home'));
export const leadLayout = (): LayoutBody => seed('layout', 'Lead.Lead_Layout') as LayoutBody;

export const field = (name: string, type: FieldDef['type'] = 'string', more: Partial<FieldDef> = {}): FieldDef => ({ object: 'Lead', name, label: name.replace(/__c$/, '').replaceAll('_', ' '), type, custom: name.endsWith('__c'), createable: true, updateable: true, ...more });
