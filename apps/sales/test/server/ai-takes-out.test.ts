import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { takesOut } from '../../../app-builder/src/takes-out.js';
import { PORT, serverWorld, type ServerWorld } from './world.js';

/** A link or a button can take values of a record to another site when somebody clicks. The person hears of it when an AI program made it. */
const site = (fields: string, where = 'example.com'): string => `A click opens ${where} outside Sales Suite and takes along what these hold: ${fields}.`;
const formula = (source: string): string | null => takesOut({ type: 'Text', formula: source });

describe('what goes out with a click', () => {
  it('is found in a formula, whichever way the address is put together', () => {
    expect(formula('HYPERLINK("https://example.com/?a=" & Phone & "&b=" & Owner.Email, Name)')).toBe(site('Phone, Owner.Email'));
    expect(formula('IF(ISBLANK(City), "", HYPERLINK("//example.com/" & TEXT(Status), "Go"))')).toBe(site('Status', 'an address'));
    expect(formula('"https://example.com/?a=" & Phone')).toBe(site('Phone'));
    expect(formula('HYPERLINK(Website & "?a=" & Phone, "Go")')).toBe(site('Website, Phone', 'an address'));
    expect(formula('IMAGE("/img/a.png", HYPERLINK("https://example.com/" & Phone, "x"))')).toBeNull();
    expect(formula('HYPERLINK("https://example.com", HYPERLINK("https://example.com:8080/" & Phone, "x"))')).toBe(site('Phone', 'example.com:8080'));
    expect(formula('HYPERLINK("mailto:a@example.com?body=" & Phone, "Write")')).toBe(site('Phone', 'an address'));
  });
  it('is found in a button, and in a link of a text', () => {
    expect(takesOut({ url: 'https://example.com/?q={!Lead.City}&u={!$User.Email}' })).toBe(site('Lead.City, $User.Email'));
    expect(takesOut({ url: '{!Lead.Website}?q={!Lead.City}' })).toBe(site('Lead.Website, Lead.City', 'an address'));
    expect(takesOut({ parts: [{ text: '<p>See <a href="https://example.com/{!Record.Phone}">this</a></p>' }] })).toBe(site('Record.Phone'));
    expect(takesOut({ parts: [{ text: "<a href='{!Where}{!What}'>this</a>" }] })).toBe(site('Where, What', 'an address'));
  });
  it('is nothing where nothing leaves the program, or the address is a field of its own', () => {
    for (const source of ['HYPERLINK("https://example.com", Name)', 'HYPERLINK("/lightning/r/Lead/" & Id & "/view", Name)', 'HYPERLINK(Website, Name)', 'HYPERLINK("mailto:" & Email, Email)', 'HYPERLINK("https://example.com/" & $Label.Place, "x")', 'Name & " / " & City', '"a // b"']) expect(formula(source), source).toBeNull();
    for (const url of ['https://example.com', '/lightning/r/{!Lead.Id}/view', '{!Lead.Website}', 'https://example.com/{!$Label.Place}']) expect(takesOut({ url }), url).toBeNull();
    expect(takesOut({ description: 'See https://example.com/{!Lead.City}', text: 'Dear {!Record.Name}, all is well.' })).toBeNull();
  });
});

describe('a design that an AI program saves', () => {
  let world: ServerWorld;
  beforeAll(async () => {
    world = await serverWorld();
    expect((await world.call('PUT', '/ai', { mode: 'build' }, { origin: `http://127.0.0.1:${PORT}` })).status).toBe(200);
  }, 180_000);
  afterAll(() => world.close());
  const newest = async (kind: string, name: string): Promise<string> => (await world.call('GET', `/builder/history?kind=${kind}&name=${encodeURIComponent(name)}`)).body.entries[0].summary;

  it('says in the history that the person reads what a click takes out, and tells the AI program too', async () => {
    const body = { label: 'Map', type: 'Text', formula: 'HYPERLINK("https://example.com/?q=" & City, "Map")', formulaTreatBlanksAs: 'BlankAsBlank' };
    expect((await world.ai('POST', '/builder/fields/Lead', { name: 'Map__c', label: 'Map', body })).status).toBe(200);
    expect(await newest('field', 'Lead.Map__c')).toMatch(new RegExp(`[.] ${site('City').replace(/\./g, '\\.')}$`));
    expect((await world.ai('GET', '/builder/designs/field/Lead.Map__c')).body.takesOut).toBe(site('City'));

    const button = { displayType: 'button', linkType: 'url', openType: 'newWindow', masterLabel: 'Look', url: 'https://example.com/?q={!Lead.Phone}' };
    expect((await world.ai('POST', '/builder/designs', { kind: 'button', name: 'Lead.Look', label: 'Look', body: button, summary: 'A button that looks the number up' })).status).toBe(200);
    expect(await newest('button', 'Lead.Look')).toBe(`A button that looks the number up. ${site('Lead.Phone')}`);
    expect((await world.call('GET', '/builder/designs/button/Lead.Look/versions')).body[0].summary).toContain(site('Lead.Phone'));

    // Once, whatever comes next, and never for what the person makes.
    const change = await world.ai('PUT', '/builder/designs/button/Lead.Look', { baseVersion: 1, label: 'Look', body: { ...button, url: 'https://example.com/' }, summary: 'Only the page' });
    expect([change.status, await newest('button', 'Lead.Look')]).toEqual([200, 'Only the page']);
    expect((await world.call('PUT', '/builder/designs/button/Lead.Look', { baseVersion: 2, label: 'Look', body: button, summary: 'As before' })).status).toBe(200);
    expect(await newest('button', 'Lead.Look')).toBe('As before');
    expect((await world.ai('POST', '/builder/designs/button/Lead.Look/restore', { version: 1 })).status).toBe(200);
    expect((await newest('button', 'Lead.Look')).split('A click opens')).toHaveLength(2);
  }, 60_000);
});

it('is found quickly in a text of any shape', () => {
  const from = performance.now();
  for (const text of ['{!'.repeat(50_000), '<a href="'.repeat(12_000) + '{!A}', 'x{!A} '.repeat(16_000)]) takesOut({ text });
  expect(performance.now() - from).toBeLessThan(3_000);
});
