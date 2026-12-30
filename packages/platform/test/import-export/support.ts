import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import type { ImportPlan, ImportView } from '../../src/api.js';
import type { RecordValues } from '../../src/contracts.js';
import { migrate } from '../../src/db/index.js';
import type { SeedDesign } from '../../src/design-store/index.js';
import { createImportExport, importExportMigrations, localFileStore, type FileStore, type ImportExport, type ImportExportOptions } from '../../src/import-export/index.js';
import type { PlatformOptions } from '../../src/platform.js';
import { CRM, field, object, person, picklist, testPlatform, type TestPlatform } from '../support/platform.js';

const EXTRA: readonly SeedDesign[] = [
  object('Campaign', 'Campaign', { keyPrefix: '701', nameField: { label: 'Campaign Name', type: 'Text' } }),
  object('CampaignMember', 'Campaign Member', { keyPrefix: '00v', nameField: { name: 'Name', label: 'Name', type: 'Text', required: false } }),
  field('CampaignMember.CampaignId', 'Campaign', { type: 'Lookup', referenceTo: 'Campaign', relationshipName: 'Campaign', required: true, deleteConstraint: 'Cascade' }),
  field('CampaignMember.LeadId', 'Lead', { type: 'Lookup', referenceTo: 'Lead', relationshipName: 'Lead', deleteConstraint: 'Cascade' }),
  field('CampaignMember.Status', 'Status', { type: 'Picklist', valueSet: picklist(['Sent', 'Responded'], { start: 'Sent' }) }),
  field('Lead.LeadSource', 'Lead Source', { type: 'Picklist', valueSet: picklist(['Web', 'Purchased List']) }),
  field('Lead.Deal_Number__c', 'Deal Number', { type: 'Text', length: 5 }),
  field('Lead.HasOptedOutOfEmail', 'E-mail Opt Out', { type: 'Checkbox', defaultValue: 'false' }),
  field('Lead.Secret_Note__c', 'Secret note', { type: 'Text', length: 100, access: { member: 'hidden' } }),
];

export interface Kit extends TestPlatform {
  readonly data: ImportExport;
  readonly files: FileStore;
  readonly folder: string;
  readonly log: string[];
  /** The same database seen by another server. */
  server(options?: Partial<ImportExportOptions>): ImportExport;
}

export async function kit(options: Partial<ImportExportOptions> = {}, platformOptions: Partial<PlatformOptions> = {}): Promise<Kit> {
  const platform = await testPlatform([...CRM, ...EXTRA], platformOptions);
  await migrate(platform.db, await importExportMigrations());
  const folder = await mkdtemp(join(tmpdir(), 'import-export-'));
  const files = localFileStore(folder);
  const log: string[] = [];
  const server = (more: Partial<ImportExportOptions> = {}): ImportExport => createImportExport({ platform, files, userFor: async (id) => person(id), log: (line) => log.push(line), ...options, ...more });
  return { ...platform, data: server(), files, folder, log, server };
}

export const csv = (...rows: string[]): Uint8Array => Buffer.from(rows.join('\r\n'));

export function plan(mapping: Readonly<Record<string, string | null>>, more: Partial<ImportPlan> = {}): ImportPlan {
  return { object: 'Lead', mode: 'insert', matchField: null, runAutomations: true, ownerId: null, mapping: Object.entries(mapping).map(([column, name]) => ({ column, field: name })), ...more };
}

export const byRef = { mode: 'update', matchField: 'Ref__c' } as const;

/** Uploads, chooses the suggested columns unless a mapping is given, and looks at the preview. */
export async function previewed(k: Kit, content: Uint8Array, more: Partial<ImportPlan> = {}, data = k.data): Promise<ImportView> {
  const uploaded = await data.imports.upload(k.ctx(), { fileName: 'made up.csv', content, object: more.object ?? 'Lead' });
  const suggested = Object.fromEntries(uploaded.columns.map((c) => [c.name, c.suggested]));
  await data.imports.plan(k.ctx(), uploaded.id, plan(suggested, more));
  await data.imports.preview(k.ctx(), uploaded.id);
  await data.imports.finished(uploaded.id);
  return data.imports.get(k.ctx(), uploaded.id);
}

export async function imported(k: Kit, content: Uint8Array, more: Partial<ImportPlan> = {}, confirmed: readonly string[] = []): Promise<ImportView> {
  const { id } = await previewed(k, content, more);
  k.clock.now = new Date(k.clock.now.getTime() + 60_000);
  await k.data.imports.run(k.ctx(), id, { confirmed });
  await k.data.imports.finished(id);
  k.clock.now = new Date(k.clock.now.getTime() + 60_000);
  return k.data.imports.get(k.ctx(), id);
}

export async function undone(k: Kit, id: string): Promise<ImportView> {
  await k.data.imports.undo(k.ctx(), id);
  await k.data.imports.finished(id);
  return k.data.imports.get(k.ctx(), id);
}

export async function bytesOf(content: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const pieces: Uint8Array[] = [];
  for await (const piece of content) pieces.push(piece);
  return Buffer.concat(pieces);
}

export async function resultLines(k: Kit, id: string, which?: 'all' | 'succeeded' | 'failed'): Promise<string[]> {
  const { content } = await k.data.imports.results(k.ctx(), id, which);
  return (await bytesOf(content)).toString('utf8').replace('\ufeff', '').trimEnd().split('\r\n');
}

/** Leads by Ref. */
export async function leads(k: Kit, fields: readonly string[]): Promise<Map<string, RecordValues>> {
  const { records } = await k.records.query(k.ctx('job'), { object: 'Lead', fields: ['Id', 'Ref__c', ...fields] });
  return new Map(records.map((r) => [String(r.values['Ref__c']), r.values]));
}

export const ref = (n: number): string => `12-${String(3_456_000 + n)}`;

/** The 25 made-up leads that most tests import. */
export function testLeads(count = 25): Uint8Array {
  const rows = Array.from({ length: count }, (_, i) => `"Example Widgets ${i}, LLC",Tester ${i},${ref(i)},555-555-01${String(i % 100).padStart(2, '0')},Northfield,IL,"$1,250,000"`);
  return csv('Company,Last Name,Ref,Phone,City,State/Province,Deal Size', ...rows);
}

/** A workbook as Excel writes it, from the XML of its sheet. */
export function workbook(sheetData: string, shared: readonly string[] = [], more: { readonly date1904?: boolean; readonly relations?: string; /** Of the cells with style 4. */ readonly format?: string } = {}): Uint8Array {
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return zipSync({
    'xl/workbook.xml': strToU8(`<workbook ${main}><workbookPr${more.date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Leads" sheetId="1" r:id="rId7"/><sheet name="Other" sheetId="2" r:id="rId8"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId8" Target="worksheets/sheet9.xml"/><Relationship Id="rId7" Target="worksheets/sheet1.xml"/>' + (more.relations ?? '') + '</Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet ${main}><sheetData>${sheetData}</sheetData></worksheet>`),
    'xl/styles.xml': strToU8(`<styleSheet ${main}><numFmts><numFmt numFmtId="164" formatCode="[$-409]m/d/yy\\ h:mm\\ AM/PM;@"/><numFmt numFmtId="165" formatCode="${more.format ?? '[Red]&quot;days&quot;0.00'}"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="165"/></cellXfs></styleSheet>`),
    'xl/sharedStrings.xml': strToU8(`<sst ${main}>${shared.join('')}</sst>`),
  });
}
