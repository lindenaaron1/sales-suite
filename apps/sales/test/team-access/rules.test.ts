import { describe, expect, it } from 'vitest';
import type { RecordRight } from '@sales-suite/platform/team-api';
import type { SalesUser } from '../../src/server/core/users.js';
import type { SalesRoute } from '../../src/server/http/route.js';
import { allHeld, mayBuild, mayUse, type Need } from '../../src/server/team/need.js';
import { mayAnywhere, NO_RIGHTS, rightsOn, roleRights, SERVER_RIGHTS, sharingOf, SOLO_RIGHTS, type Rights } from '../../src/server/team/rights.js';
import { Reaching, type Facts, type ObjectFacts } from '../../src/server/team/rows.js';

/** The rules by themselves, without a database. */
const SIX: readonly RecordRight[] = ['see', 'create', 'edit', 'delete', 'import', 'export'];
const all = (value: boolean) => Object.fromEntries(SIX.map((right) => [right, value]));

const rights = (given: Partial<Rights> & { readonly objects?: Readonly<Record<string, readonly RecordRight[]>>; readonly sharings?: Readonly<Record<string, string>> } = {}): Rights => ({
  all: false, role: 'rep', team: [], apps: null, program: { builder: false, reports: true, transfer: false },
  may: (object, right) => (given.objects?.[object.toLowerCase()] ?? ['see', 'create', 'edit', 'delete']).includes(right),
  sharing: (object) => sharingOf(given.sharings ?? {}, object),
  ...given,
});
const person = (role: string, of: Rights): SalesUser => ({ id: '005000000000000AAA', role, values: {}, timeZone: 'UTC', rights: of });

describe('what is kept of a role', () => {
  it('gives no right that is not plainly given, whatever is in it', () => {
    for (const broken of [null, 7, 'all', [], { objects: 5, others: 'yes', program: [] }, { others: { see: 'true', edit: 1 } }]) {
      const read = roleRights(broken);
      expect(read.others).toEqual(all(false));
      expect(read.program).toEqual({ builder: false, reports: false, transfer: false });
      expect(read.objects).toEqual({});
    }
  });

  it('takes every other right away where the records can\'t be seen', () => {
    const read = roleRights({ objects: { Lead: { see: false, edit: true, export: true }, Account: { see: true, export: true } }, others: { see: true, create: true }, program: { reports: true, more: true } });
    expect(read.objects['lead']).toEqual(all(false));
    expect(read.objects['account']).toEqual({ ...all(false), see: true, export: true });
    expect(read.others).toEqual({ ...all(false), see: true, create: true });
    expect(read.program).toEqual({ builder: false, reports: true, transfer: false });
  });

  it('knows the sharing of an object only by the three words', () => {
    expect([sharingOf({ lead: 'read' }, 'Lead'), sharingOf({ lead: 'edit' }, 'LEAD'), sharingOf({ lead: 'everything' }, 'Lead'), sharingOf({}, 'Lead')]).toEqual(['read', 'edit', 'private', 'private']);
  });
});

describe('the rights on a person', () => {
  it('are every right only for the one person of a program without a team and for the server; anybody else without rights has none', () => {
    expect(rightsOn({ id: 'a', role: 'owner', values: {}, timeZone: 'UTC' })).toBe(SOLO_RIGHTS);
    expect(rightsOn({ id: 'system', role: 'system', values: {}, timeZone: 'UTC' })).toBe(SERVER_RIGHTS);
    for (const role of ['admin', 'manager', 'rep', '', 'Owner']) expect(rightsOn({ id: 'a', role, values: {}, timeZone: 'UTC' })).toBe(NO_RIGHTS);
    expect(NO_RIGHTS.may('Lead', 'see')).toBe(false);
    expect([SOLO_RIGHTS.all, SERVER_RIGHTS.all, NO_RIGHTS.all]).toEqual([true, true, false]);
    // Rights that came with the person count, whatever the role says.
    expect(rightsOn(person('owner', NO_RIGHTS))).toBe(NO_RIGHTS);
    expect(mayAnywhere(NO_RIGHTS, 'export')).toBe(false);
    expect(mayAnywhere(SOLO_RIGHTS, 'export')).toBe(true);
  });
});

describe('what a route needs', () => {
  const route = (need: Need) => ({ need });
  const NEEDS: readonly Need[] = ['in', 'admin', 'builder', 'reports', 'import', 'export', 'object:see', 'object:delete'];
  const may = (user: SalesUser) => NEEDS.filter((need) => mayUse(route(need), user));

  it('is asked of each person by their rights', () => {
    expect(may(person('owner', SOLO_RIGHTS))).toEqual(NEEDS);
    expect(may(person('admin', { ...rights(), all: true }))).toEqual(NEEDS);
    expect(may(person('rep', rights()))).toEqual(['in', 'reports', 'object:see', 'object:delete']);
    expect(may(person('rep', rights({ program: { builder: false, reports: false, transfer: true } })))).toEqual(['in', 'object:see', 'object:delete']);
    expect(may(person('rep', NO_RIGHTS))).toEqual([]);
    expect(may({ ...person('rep', rights()), rights: undefined } as unknown as SalesUser)).toEqual([]);
  });

  it('takes the App Builder only with both the right and the app', () => {
    const builder = { builder: true, reports: true, transfer: false };
    expect(mayBuild(person('rep', rights({ program: builder })))).toBe(true);
    expect(mayBuild(person('rep', rights({ program: builder, apps: ['Sales', 'App_Builder'] })))).toBe(true);
    expect(mayBuild(person('rep', rights({ program: builder, apps: ['Sales'] })))).toBe(false);
    expect(mayBuild(person('rep', rights({ apps: ['App_Builder'] })))).toBe(false);
  });

  it('must be said by every route, or the program does not start', () => {
    const run = async (): Promise<null> => null;
    const good = { method: 'GET', path: '/made-up', work: 'page', need: 'in', run } as SalesRoute;
    expect(allHeld([good])).toHaveLength(1);
    expect(() => allHeld([good, { method: 'GET', path: '/forgotten', work: 'page', run } as unknown as SalesRoute])).toThrow('GET /forgotten does not say what it needs');
    expect(() => allHeld([{ ...good, need: 'everybody' as Need }])).toThrow('does not say what it needs');
    expect(() => allHeld([{ ...good, need: 'object:see' }])).toThrow('its path names none');
    expect(allHeld([{ ...good, path: '/made-up/:object', need: 'object:see' }])).toHaveLength(1);
  });
});

describe('which records a person reaches', () => {
  const object = (name: string, kind: ObjectFacts['kind'], on: ObjectFacts['on'] = []): [string, ObjectFacts] =>
    [name.toLowerCase(), { name, label: name, icon: '', table: `o_${name.toLowerCase()}`, prefix: '', kind, on }];
  const facts: Facts = {
    objects: new Map([object('Lead', 'owned'), object('Account', 'owned'), object('User', 'open'), object('Boat__c', 'owned')]),
    ownedByApps: new Map([['boat__c', ['harbor-id']]]), about: new Map(),
    apps: [{ id: 'harbor-id', name: 'Harbor', ofProgram: false, objects: new Set(['boat__c']) }],
  } as unknown as Facts;
  const reaching = (of: Rights) => new Reaching(facts, '005ME', of);
  const sql = (of: Rights, objectName: string, reach: 'see' | 'edit' | 'delete') => reaching(of).rule(reach)!(objectName, 't');

  it('is their own records and those of the people below them, where the object is private', () => {
    const rule = sql(rights({ team: ['005A', '005B'] }), 'Lead', 'see')!;
    for (const id of ['005ME', '005A', '005B']) expect(rule).toContain(`'${id}'`);
    expect(rule).toContain('t.ownerid');
    expect(sql(rights(), 'Lead', 'see')).not.toContain('005A');
    expect(sql(rights(), 'Lead', 'edit')).toBe(sql(rights(), 'Lead', 'see'));
  });

  it('is every record for reading where the sharing says read, and for changing where it says edit, but never for deleting', () => {
    const read = rights({ sharings: { lead: 'read' } });
    expect(sql(read, 'Lead', 'see')).toBeNull();
    expect(sql(read, 'Lead', 'edit')).toContain("'005ME'");
    const edit = rights({ sharings: { lead: 'edit' } });
    expect([sql(edit, 'Lead', 'see'), sql(edit, 'Lead', 'edit')]).toEqual([null, null]);
    expect(sql(edit, 'Lead', 'delete')).toContain("'005ME'");
  });

  it('is nothing of an object that the role does not see, that is not known, or whose app is off for the person', () => {
    expect(sql(rights({ objects: { lead: [] } }), 'Lead', 'see')).toBe('FALSE');
    expect(sql(rights(), 'Nothing__c', 'see')).toBe('FALSE');
    expect(sql(rights({ apps: ['Sales'] }), 'Boat__c', 'see')).toBe('FALSE');
    expect(sql(rights({ apps: ['Harbor'] }), 'Boat__c', 'see')).toContain("'005ME'");
    expect(sql(rights({ apps: ['Harbor'] }), 'Lead', 'see')).toBe('FALSE');
    expect(reaching(rights({ apps: ['Harbor'] })).may('Lead', 'see')).toBe(false);
    // Seeing is not changing.
    expect(sql(rights({ objects: { lead: ['see'] } }), 'Lead', 'edit')).toBe('FALSE');
    expect(sql(rights({ objects: { lead: ['see', 'edit'] } }), 'Lead', 'delete')).toBe('FALSE');
  });

  it('is every record of the people to read, only the person\'s own to change, and none to delete', () => {
    expect(sql(rights(), 'User', 'see')).toBeNull();
    expect(sql(rights(), 'User', 'edit')).toBe("t.id = '005ME'");
    expect(sql(rights(), 'User', 'delete')).toBe('FALSE');
  });

  it('is everything for somebody to whom nothing is closed', () => {
    expect(reaching({ ...rights(), all: true }).rule('see')).toBeNull();
    expect(reaching(SOLO_RIGHTS).rule('delete')).toBeNull();
    expect(reaching(SOLO_RIGHTS).may('Nothing__c', 'export')).toBe(true);
  });

  it('never puts a text into the statement as it came', () => {
    const rule = sql(rights({ team: ["005'); DROP TABLE o_lead; --"] }), 'Lead', 'see')!;
    expect(rule).toContain("'005''); DROP TABLE o_lead; --'");
  });
});
