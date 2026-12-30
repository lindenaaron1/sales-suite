// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';
import type { SessionView } from '../../../../packages/platform/src/api.js';
import { crmWith, draw, SESSION } from '../../../test/dom';
import { askState } from '../../team/store';
import { DataTable } from '../../ui';
import { REPORTS } from '../components/reports';
import { PageContext } from '../page/context';
import { Screen } from '../shell/routes';

/** In a team, for somebody with these rights. */
const as = (permissions: readonly string[]): SessionView => ({ ...SESSION, user: { ...SESSION.user, permissions }, can: { sales: true, builder: false, importExport: false } } as unknown as SessionView);
const text = (): string => document.body.textContent ?? '';
beforeAll(async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ mode: 'office', step: 'in', team: 'Harbor Supplies' }));
  await askState();
});

it('says that reports are not switched on, at every address of theirs, and asks the server for none', async () => {
  const report = vi.fn(async () => ({}));
  for (const path of ['o/Report/home', 'r/Report/Open_Leads/view', 'o/Dashboard/home', 'r/Dashboard/Team/view']) {
    await draw(<Screen path={path} query={new URLSearchParams()} />, crmWith({ report }), as(['Lead.see']));
    expect(text(), path).toContain("Reports and dashboards aren't switched on for you.");
  }
  await draw(<Screen path="o/Report/home" query={new URLSearchParams()} />, crmWith({ report }), as(['Lead.see', 'reports']));
  expect(text()).not.toContain('switched on for you');
  for (const { draw: Component } of REPORTS) {
    await draw(<PageContext value={{ record: null, made: false } as never}><Component place={{} as never} component={{ componentInstanceProperties: [{ name: 'reportName', value: 'Open_Leads' }, { name: 'dashboardName', value: 'Team' }] } as never} /></PageContext>, crmWith({ report }), as(['Lead.see']));
    expect(document.querySelector('#page article, #page .slds-card')).toBeNull();
  }
  expect(report).not.toHaveBeenCalled();
});

it('the menu of a line in a table says whose it is', async () => {
  await draw(<DataTable label="People" columns={[{ id: 'name', label: 'Name', text: (r: { name: string }) => r.name, render: (r) => r.name }]} rows={[{ name: 'Ben Carver' }]} rowId={(r) => r.name} rowActions={() => [{ id: 'edit', label: 'Edit', onSelect: () => undefined }]} />);
  const menu = document.querySelector('.sf-td-actions button')!;
  expect(`${menu.getAttribute('aria-label') ?? menu.getAttribute('title') ?? menu.textContent}`).toBe('Show 1 more actions for Ben Carver');
});
