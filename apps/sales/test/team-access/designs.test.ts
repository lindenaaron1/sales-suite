import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Platform, RunContext } from '@sales-suite/platform';
import { NO_RIGHTS, type Rights } from '../../src/server/team/rights.js';
import { readFacts, Reaching } from '../../src/server/team/rows.js';
import { teamWorld, type TeamWorld } from './world.js';

/** What somebody who may use the App Builder can and can't do to the rules of the team by changing a design. */
let world: TeamWorld;
let deal: string;

beforeAll(async () => {
  world = await teamWorld({ wide: true });
  deal = await world.make('Opportunity', { Name: 'Kept deal', StageName: 'Prospecting', CloseDate: '2027-01-31', Amount: 5000 }, 'b1');
}, 180_000);
afterAll(() => world.close());

const design = (kind: string, name: string) => world.as('des').good('GET', `/builder/designs/${kind}/${encodeURIComponent(name)}`);

describe('whether the records of an object have owners', () => {
  it('can not be changed once the object is there, by nobody', async () => {
    const now = await design('object', 'Opportunity');
    for (const who of ['des', 'ada'] as const) {
      const answer = await world.as(who).call('PUT', '/builder/designs/object/Opportunity', { label: now.label, body: { ...now.body, hasOwner: false }, baseVersion: now.version });
      expect(answer.status, who).toBe(400);
      expect(JSON.stringify(answer.body), who).toContain("Whether records have an owner can't be changed any more.");
    }
    // The deal of the other team stays out of sight.
    expect((await world.as('a1').call('GET', `/records/Opportunity/${deal}`)).status).toBe(404);
    expect((await world.as('des').call('GET', `/records/Opportunity/${deal}`)).status).toBe(404);
    expect((await world.as('b1').call('GET', `/records/Opportunity/${deal}`)).status).toBe(200);
  });

  it('is believed only of an object made in the App Builder: one of the program without an owner is closed to all but admins', async () => {
    const objects = [
      { name: 'Opportunity', label: 'Opportunity', icon: '', keyPrefix: '006', custom: false, hasOwner: false },
      { name: 'Shelf__c', label: 'Shelf', icon: '', keyPrefix: 'a01', custom: true, hasOwner: false },
    ];
    const platform = {
      records: { objects: async () => objects, describe: async () => ({ fields: [] }) },
      designs: { appOwners: async () => ({ apps: [], owners: new Map(), about: new Map() }) },
    } as unknown as Pick<Platform, 'records' | 'designs'>;
    const facts = await readFacts(platform, {} as RunContext);
    const rep: Rights = { ...NO_RIGHTS, role: 'rep', may: () => true, sharing: () => 'private' };
    const rule = (object: string) => new Reaching(facts, '005ME', rep).rule('see')!(object, 't');
    expect(rule('Opportunity')).toBe('FALSE');
    expect(rule('Shelf__c')).toBeNull();
  });

  it('can be left out for a new object, and the team\'s log says so', async () => {
    await world.written();
    const made = await world.as('des').call('POST', '/builder/designs', { kind: 'object', name: 'Shelf__c', label: 'Shelf', body: { label: 'Shelf', pluralLabel: 'Shelves', keyPrefix: 'a7s', nameField: { label: 'Shelf Name', type: 'Text' }, hasOwner: false } });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const lines = (await world.written()).filter((line) => line.what === 'sharing-changed');
    expect(lines.map((line) => line.text)).toEqual(['Shelf: its records have no owners, so everybody whose role sees them sees and changes all of them']);
    expect(lines[0]!.who).toBe(world.id.des);
  });
});

describe('a lookup of an object made in the App Builder', () => {
  let room: string;
  let account: string;

  beforeAll(async () => {
    const ada = world.as('ada');
    await ada.good('POST', '/builder/objects', { name: 'Room__c', label: 'Room', pluralLabel: 'Rooms', nameField: { type: 'Text', label: 'Room Name' } });
    await ada.good('POST', '/builder/fields/Room__c', { name: 'Account__c', label: 'Account', body: { type: 'Lookup', referenceTo: 'Account', relationshipName: 'Rooms', deleteConstraint: 'SetNull' } });
    account = await world.make('Account', { Name: 'Readable Co' }, 'b2');
    room = await world.make('Room__c', { Name: 'Private room', Account__c: account }, 'b1');
  }, 120_000);

  it('that deletes along leaves the records with their owners: private stays private', async () => {
    expect((await world.as('a1').call('GET', `/records/Room__c/${room}`)).status).toBe(404);
    const field = await world.as('ada').good('GET', '/builder/designs/field/Room__c.Account__c');
    await world.as('ada').good('PUT', '/builder/designs/field/Room__c.Account__c', { label: field.label, body: { ...field.body, deleteConstraint: 'Cascade' }, baseVersion: field.version });

    expect((await world.as('a1').call('GET', `/records/Room__c/${room}`)).status).toBe(404);
    expect((await world.as('b2').call('GET', `/records/Room__c/${room}`)).status).toBe(404);
    expect((await world.as('b1').call('PATCH', `/records/Room__c/${room}`, { values: { Name: 'Still mine' } })).status).toBe(200);
    const sharing = await world.as('ada').good('GET', '/team/roles');
    expect(sharing.objects.find((o: { name: string }) => o.name === 'Room__c')).toMatchObject({ sharing: 'private', follows: [] });
  });

  it('that was made as the detail of a master makes the records go by their master', async () => {
    const ada = world.as('ada');
    await ada.good('POST', '/builder/objects', { name: 'Desk__c', label: 'Desk', pluralLabel: 'Desks', nameField: { type: 'Text', label: 'Desk Name' } });
    await ada.good('POST', '/builder/fields/Desk__c', { name: 'Account__c', label: 'Account', body: { type: 'MasterDetail', referenceTo: 'Account', relationshipName: 'Desks' } });
    const mine = await world.make('Account', { Name: 'Owned by a1' }, 'a1');
    const desk = await world.make('Desk__c', { Name: 'Shared desk', Account__c: mine });
    // Accounts are read by everybody and changed by their owner and those above.
    expect((await world.as('b1').call('GET', `/records/Desk__c/${desk}`)).status).toBe(200);
    expect((await world.as('b1').call('PATCH', `/records/Desk__c/${desk}`, { values: { Name: 'Taken' } })).status).toBe(403);
    expect((await world.as('a1').call('PATCH', `/records/Desk__c/${desk}`, { values: { Name: 'Moved' } })).status).toBe(200);
    const sharing = await world.as('ada').good('GET', '/team/roles');
    expect(sharing.objects.find((o: { name: string }) => o.name === 'Desk__c')).toMatchObject({ sharing: null, follows: ['Account'] });
  });

  it('is made the detail of a master, on an object that has records, by an admin only', async () => {
    const at = '/builder/designs/field/Room__c.Account__c';
    const ONLY = 'Only an admin can make the records of this object go by another record.';
    const field = await design('field', 'Room__c.Account__c');
    const turned = await world.as('des').call('PUT', at, { label: field.label, body: { ...field.body, type: 'MasterDetail', deleteConstraint: undefined }, baseVersion: field.version });
    expect([turned.status, JSON.stringify(turned.body)]).toEqual([403, expect.stringContaining(ONLY)]);
    const added = await world.as('des').call('POST', '/builder/fields/Room__c', { name: 'Contact__c', label: 'Contact', body: { type: 'MasterDetail', referenceTo: 'Contact', relationshipName: 'Rooms' } });
    expect([added.status, JSON.stringify(added.body)]).toEqual([403, expect.stringContaining(ONLY)]);
    expect((await world.as('a1').call('GET', `/records/Room__c/${room}`)).status).toBe(404);
    expect((await world.as('b1').call('PATCH', `/records/Room__c/${room}`, { values: { Name: 'Mine as before' } })).status).toBe(200);

    // On an object without records nothing is opened: whoever may build does it.
    await world.as('des').good('POST', '/builder/objects', { name: 'Crate__c', label: 'Crate', pluralLabel: 'Crates', nameField: { type: 'Text', label: 'Crate Name' } });
    await world.as('des').good('POST', '/builder/fields/Crate__c', { name: 'Account__c', label: 'Account', body: { type: 'MasterDetail', referenceTo: 'Account', relationshipName: 'Crates' } });

    // A master that points at another object, or comes back from the recycle bin, would open the records as well.
    const master = await design('field', 'Desk__c.Account__c');
    const pointed = await world.as('des').call('PUT', '/builder/designs/field/Desk__c.Account__c', { label: master.label, body: { ...master.body, referenceTo: 'Contact' }, baseVersion: master.version });
    expect([pointed.status, JSON.stringify(pointed.body)]).toEqual([403, expect.stringContaining(ONLY)]);
    await world.as('des').good('DELETE', '/builder/designs/field/Desk__c.Account__c');
    const back = await world.as('des').call('POST', `/builder/bin/${master.id}/restore`, {});
    expect([back.status, JSON.stringify(back.body)]).toEqual([403, expect.stringContaining(ONLY)]);
    expect((await world.as('ada').call('POST', `/builder/bin/${master.id}/restore`, {})).status).toBe(200);

    const now = await world.as('ada').good('GET', at);
    await world.as('ada').good('PUT', at, { label: now.label, body: { ...now.body, type: 'MasterDetail', deleteConstraint: undefined }, baseVersion: now.version });
    expect((await world.as('a1').call('GET', `/records/Room__c/${room}`)).status).toBe(200);
  });
});

describe('somebody who may use the App Builder and is no admin', () => {
  const flow = {
    label: 'Try it', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Get_It' } },
    recordLookups: [{ name: 'Get_It', label: 'Get It', object: 'Opportunity', filterLogic: 'and', filters: [{ field: 'Name', operator: 'EqualTo', value: { stringValue: 'Kept deal' } }], getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: 'Keep' } }],
    variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }],
    assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'found', operator: 'Assign', value: { elementReference: 'Get_It.Name' } }] }],
  };
  const tryOut = (who: 'des' | 'ada') => world.as(who).call('POST', '/builder/flows/debug', { name: 'Try_It', body: flow, inputs: {} });

  it('tries an automation out with their own reach: a record they can\'t open is not found', async () => {
    const theirs = await tryOut('des');
    expect(theirs.status, JSON.stringify(theirs.body).slice(0, 400)).toBe(200);
    // The name stands only where they typed it themself, in the condition.
    expect(theirs.body.result).toMatchObject({ status: 'finished', outputs: { found: null } });
    expect(theirs.body.result.trace.find((step: { kind: string }) => step.kind === 'Result').lines).toEqual(['No records found.']);
    expect(JSON.stringify(theirs.body)).not.toContain(deal);
    // An admin's try reaches everything, as the real run does.
    expect((await tryOut('ada')).body.result).toMatchObject({ status: 'finished', outputs: { found: 'Kept deal' } });
    // On a record they can't open it doesn't start at all.
    const onIt = await world.as('des').call('POST', '/builder/flows/debug', { name: 'Try_It', body: { ...flow, start: { ...flow.start, object: 'Opportunity', recordTriggerType: 'Update', triggerType: 'RecordAfterSave' } }, inputs: {}, record: { id: deal } });
    expect(JSON.stringify(onIt.body)).not.toContain('Kept deal');
    expect(onIt.status).toBe(404);
  });

  it('can\'t change which roles a field is hidden from or locked for: only an admin can', async () => {
    const amount = () => world.as('ada').good('GET', '/builder/designs/field/Opportunity.Amount');
    const put = async (who: 'des' | 'ada', change: object) => {
      const now = await amount();
      return world.as(who).call('PUT', '/builder/designs/field/Opportunity.Amount', { label: now.label, body: { ...now.body, ...change }, baseVersion: now.version });
    };
    expect((await put('ada', { access: { designer: 'hidden' } })).status).toBe(200);

    for (const access of [{}, { designer: 'readOnly' }, { designer: 'hidden', rep: 'hidden' }]) {
      const refused = await put('des', { access });
      expect(refused.status, JSON.stringify(access)).toBe(403);
      expect(JSON.stringify(refused.body), JSON.stringify(access)).toContain('Only an admin can change which roles a field is hidden from or locked for.');
    }
    expect((await amount()).body.access).toEqual({ designer: 'hidden' });
    // Everything else of the field is theirs to change.
    expect((await put('des', { inlineHelpText: 'What the deal is worth' })).status).toBe(200);
    expect((await amount()).body).toMatchObject({ access: { designer: 'hidden' }, inlineHelpText: 'What the deal is worth' });

    const made = (who: 'des' | 'ada', name: string, more: object) => world.as(who).call('POST', '/builder/fields/Opportunity', { name, label: name.replace('__c', ''), body: { type: 'Text', length: 40, ...more } });
    expect((await made('des', 'Closed_Word__c', { access: { rep: 'hidden' } })).status).toBe(403);
    expect((await made('des', 'Open_Word__c', {})).status).toBe(200);
    expect((await made('ada', 'Admin_Word__c', { access: { rep: 'hidden' } })).status).toBe(200);
  });
});
