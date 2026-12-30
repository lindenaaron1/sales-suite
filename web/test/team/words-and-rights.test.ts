import { describe, expect, it } from 'vitest';
import type { PersonRow } from '../../../packages/platform/src/team-api.js';
import { realLength, strengthOf } from '../../src/lib/password';
import { allowedOf, mayPress, neededFor } from '../../src/lib/rights';
import { addLine, ADDRESS, configPart, configText, KEY, toldLine, toldOf } from '../../src/settings/commands';
import { kindText } from '../../src/settings/team/Log';
import { below } from '../../src/settings/team/People';
import { draftOf, withRight } from '../../src/settings/team/Roles';
import { DoorError } from '../../src/team/door';
import { tokenOf } from '../../src/team/Invitation';
import { howLong, noAnswer, wentWrong } from '../../src/team/words';

describe('how good a password is', () => {
  it('says what is missing until it is long enough', () => {
    expect(strengthOf('')).toMatchObject({ level: 0 });
    expect(strengthOf('elevenchars')).toEqual({ level: 0, text: '1 more character.' });
    expect(strengthOf('short')).toEqual({ level: 0, text: '7 more characters.' });
  });
  it('takes long words that have nothing to do with the person', () => {
    expect(strengthOf('copper lantern voyage marble').level).toBe(3);
    expect(strengthOf('Tr7#kv!mQz2p').level).toBe(2);
  });
  it('is not fooled by common words, rows of keys, repeated letters or the own name', () => {
    for (const easy of ['passwordpassword', 'qwertyuiop1234', 'aaaaaaaaaaaaaaaa', 'abcabcabcabcabc', '123456789012345', 'welcome2026!!']) expect(strengthOf(easy).level, easy).toBe(1);
    expect(strengthOf('riverajamie-2026', ['Jamie Rivera']).level).toBe(1);
    expect(realLength('jamie', ['Jamie'])).toBeLessThan(3);
  });
});

const session = (permissions: readonly string[], builder = false) => ({ user: { id: 'u', name: 'N', permissions }, can: { builder } }) as unknown as Parameters<typeof allowedOf>[0];
const button = (target: string, type: 'standard' | 'quickAction' | 'flow' = 'standard', body: object | null = null) => ({ type, target, body }) as Parameters<typeof mayPress>[1];

describe('what a person may do', () => {
  it('one person may do everything, whatever the session says', () => {
    const solo = allowedOf(session([]), 'solo');
    expect([solo.team, solo.admin, solo.program.transfer, solo.may('Lead', 'delete'), mayPress(solo, button('Delete'), 'Lead', { edit: false, delete: false })]).toEqual([false, true, true, true, true]);
  });
  it('an admin may do everything in a team', () => {
    const admin = allowedOf(session(['users.manage'], true), 'office');
    expect([admin.team, admin.admin, admin.program.builder, admin.program.transfer, admin.may('Lead', 'export')]).toEqual([true, true, true, true, true]);
  });
  it('no right at all is told too, and takes every button away', () => {
    const none = allowedOf(session(['reports', 'Lead.none', 'Account.see']), 'office');

    expect((['see', 'create', 'edit', 'delete', 'import', 'export'] as const).filter((r) => none.may('Lead', r))).toEqual([]);
    expect(none.may('Account', 'see')).toBe(true);
  });
  it('anybody else goes by the lines of their role', () => {
    const rep = allowedOf(session(['reports', 'Lead.see', 'Lead.create', 'Lead.edit']), 'server');
    expect(rep).toMatchObject({ admin: false, program: { builder: false, reports: true, transfer: false } });
    expect(['create', 'edit', 'delete', 'import', 'export'].map((r) => rep.may('Lead', r as 'create'))).toEqual([true, true, false, false, false]);
    // An object of the program that no line speaks about: the button is there, and the server decides. One that was made here is closed.
    expect([rep.may('Task', 'create'), rep.may('Project__c', 'create')]).toEqual([true, false]);
  });
  it('knows which right on which object a button needs', () => {
    expect(['New', 'Clone', 'Import', 'Edit', 'Convert', 'Delete'].map((t) => neededFor(button(t), 'Lead'))).toEqual([['Lead', 'create'], ['Lead', 'create'], ['Lead', 'import'], ['Lead', 'edit'], ['Lead', 'edit'], ['Lead', 'delete']]);
    expect(neededFor(button('LogACall'), 'Lead')).toEqual(['Task', 'create']);
    expect(neededFor(button('NewOpportunity'), 'Account')).toEqual(['Opportunity', 'create']);
    expect(neededFor(button('Add_Child', 'quickAction', { type: 'Create', targetObject: 'Contact' }), 'Account')).toEqual(['Contact', 'create']);
    expect(neededFor(button('Set_Status', 'quickAction', { type: 'Update' }), 'Account')).toEqual(['Account', 'edit']);
    expect([neededFor(button('Write', 'quickAction', { type: 'SendEmail' }), 'Lead'), neededFor(button('Run', 'flow'), 'Lead'), neededFor(button('PrintableView'), 'Lead')]).toEqual([null, null, null]);
  });
  it('believes what the server says about the one record a button stands on', () => {
    const rep = allowedOf(session(['Lead.see', 'Lead.edit', 'Lead.delete', 'Task.see']), 'server');
    expect(mayPress(rep, button('Edit'), 'Lead', { edit: false, delete: false })).toBe(false);
    expect(mayPress(rep, button('Delete'), 'Lead', { edit: true, delete: true })).toBe(true);
    expect(mayPress(rep, button('NewTask'), 'Lead', { edit: true, delete: true })).toBe(false);
  });
});

describe('the pages for an admin', () => {
  it('finds everybody below a person, so that nobody becomes the manager of their own manager', () => {
    const people = [['a', null], ['b', 'a'], ['c', 'b'], ['d', 'a'], ['e', null]].map(([id, managerId]) => ({ id, managerId })) as Pick<PersonRow, 'id' | 'managerId'>[];
    expect([...below(people, 'a')].filter((id) => id !== 'a').sort()).toEqual(['b', 'c', 'd']);
    // A ring that should never be there doesn't hang the page.
    expect([...below([{ id: 'x', managerId: 'y' }, { id: 'y', managerId: 'x' }], 'x')]).toContain('y');
  });
  it('takes the other rights away with "see", and gives "see" with any other', () => {
    const none = { see: false, create: false, edit: false, delete: false, import: false, export: false };
    expect(withRight(none, 'edit', true)).toEqual({ ...none, see: true, edit: true });
    expect(withRight({ ...none, see: true, create: true, export: true }, 'see', false)).toEqual(none);
    expect(withRight({ ...none, see: true, create: true }, 'create', false)).toEqual({ ...none, see: true });
  });
  it('has plain words for every kind of line in the activity log', () => {
    expect([kindText('sign-in-refused'), kindText('backup-restored')]).toEqual(['Sign-in refused', 'Backup restored']);
    expect(kindText('office-changed')).toBe('Main computer or its connection changed');
  });
});

describe('what the sign-in pages say', () => {
  it('tells the time to wait in words', () => {
    expect([1, 59, 60, 61, 125, 3600, 7260].map(howLong)).toEqual(['1 second', '59 seconds', '1 minute', '1 minute 1 second', '2 minutes 5 seconds', '1 hour', '2 hours 1 minute']);
  });
  it('names the main computer in an office and the server elsewhere', () => {
    expect(noAnswer('office')).toContain('The main computer');
    expect(noAnswer('server')).toContain('The server');
    expect(noAnswer('solo')).toContain('Sales Suite does not answer.');
  });
  it("prefers the server's own sentence", () => {
    expect(wentWrong(new DoorError(400, 'The name or the password is not right.', null), 'office', 'x')).toBe('The name or the password is not right.');
    expect(wentWrong(new DoorError(429, '', 30), 'office', 'x')).toBe('There were too many tries.');
    expect(wentWrong(new DoorError(503, '', null), 'office', 'x')).toBe(noAnswer('office'));
    expect(wentWrong(new DoorError(500, '', null), 'office', 'It did not work.')).toBe('It did not work.');
  });
  it('reads the invitation from the part of the address that no server ever logs', () => {
    expect(tokenOf({ hash: '#abc-123_x' })).toBe('abc-123_x');
    expect(tokenOf({ hash: '#token=abc' })).toBe('abc');
    expect(tokenOf({ hash: '#abc%' })).toBe('abc%');
    expect(tokenOf({ hash: '' })).toBe('');
  });
});

describe('the rights of a role', () => {
  it('are found whichever way the server writes the name of an object', () => {
    const see = { see: true, create: false, edit: false, delete: false, import: false, export: false };
    const program = { builder: false, reports: true, transfer: false };
    expect(draftOf({ objects: { Lead: see, opportunity: see }, program })).toEqual({ objects: { lead: see, opportunity: see }, program });
  });
});

describe('the AI connection with a key', () => {
  const parts = ['/usr/bin/node', '/opt/sales-suite/mcp.mjs'];
  it('puts the key into the line and into the file', () => {
    const told = { [KEY]: 'ssk_abc', [ADDRESS]: 'https://crm.example.com' };
    expect(toldLine(told, '--env', false)).toBe('--env SALES_SUITE_KEY=ssk_abc --env SALES_SUITE_URL=https://crm.example.com');
    expect(addLine('codex mcp add', parts, false, toldLine({ [KEY]: 'ssk_abc' }, '--env', false))).toBe('codex mcp add sales-suite --env SALES_SUITE_KEY=ssk_abc -- /usr/bin/node /opt/sales-suite/mcp.mjs');
    expect(JSON.parse(configText(parts, told)).mcpServers['sales-suite'].env).toEqual(told);
    expect(JSON.parse(`{${configPart(parts, told)}}`)['sales-suite'].env).toEqual(told);
  });
  it('gives the address only where it is not the usual one', () => {
    expect(toldOf('ssk_abc', 'http://127.0.0.1:4620')).toEqual({ [KEY]: 'ssk_abc' });
    expect(toldOf('ssk_abc', 'https://crm.example.com')).toEqual({ [KEY]: 'ssk_abc', [ADDRESS]: 'https://crm.example.com' });
  });
  it('says nothing of a key without a team', () => {
    expect(configText(parts)).not.toContain('env');
  });
});
