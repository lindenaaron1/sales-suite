import { useState, type ReactNode } from 'react';
import { AppRail, Avatar, GlobalHeader, GlobalSearch, NavBar, UtilityBar, type NavTab } from '..';
import { PEOPLE } from './sample';

const START: NavTab[] = [
  { id: 'home', label: 'Home', href: '#home' },
  { id: 'leads', label: 'Leads', href: '#leads', menu: [{ id: 'new', label: 'New Lead', icon: 'utility:add' }, { type: 'header', label: 'Recent records' }, { id: 'r1', label: 'Avery Example' }, { type: 'header', label: 'Recent lists' }, { id: 'l1', label: 'All Open Leads' }] },
  { id: 'opps', label: 'Opportunities', href: '#opps', menu: [{ id: 'new', label: 'New Opportunity', icon: 'utility:add' }] },
  { id: 'accounts', label: 'Accounts', href: '#accounts', menu: [{ id: 'new', label: 'New Account' }] },
  { id: 'contacts', label: 'Contacts', href: '#contacts', menu: [{ id: 'new', label: 'New Contact' }] },
  { id: 'tasks', label: 'Tasks', href: '#tasks', menu: [{ id: 'new', label: 'New Task' }] },
  { id: 'calendar', label: 'Calendar', href: '#calendar', menu: [{ id: 'new', label: 'New Event' }] },
  { id: 'reports', label: 'Reports', href: '#reports', menu: [{ id: 'new', label: 'New Report' }] },
  { id: 'dashboards', label: 'Dashboards', href: '#dashboards', menu: [{ id: 'new', label: 'New Dashboard' }] },
  { id: 'temp', label: 'Widget Works', href: '#temp', temporary: true, unsaved: true },
];

export function Frame({ current, children }: { readonly current: string; readonly children: ReactNode }) {
  const [tabs, setTabs] = useState(START);
  const [tab, setTab] = useState(current);
  const [search, setSearch] = useState('');
  const [utility, setUtility] = useState<string | null>(null);
  return (
    <div className="sf-frame">
      <AppRail current="sales" items={[{ id: 'sales', label: 'Sales', icon: 'utility:currency', href: '#sales' }, { id: 'stock', label: 'Stock', icon: 'utility:file', href: '#stock' }, { id: 'service', label: 'Service', icon: 'utility:chart', href: '#service' }, { id: 'more', label: 'All apps', icon: 'utility:apps' }]} />
      <GlobalHeader logo={<strong>Example</strong>} user={<Avatar name="Avery Example" size="small" />}
        search={<GlobalSearch value={search} onChange={setSearch} onPick={() => undefined} onSubmit={() => undefined} groups={[{ label: 'Contacts', items: PEOPLE.filter((p) => p.label.toLowerCase().includes(search.toLowerCase())) }]} />}
        actions={[{ id: 'add', label: 'Global Actions', icon: 'utility:add', menu: [{ id: 'task', label: 'New Task', icon: 'standard:task' }] }, { id: 'help', label: 'Help', icon: 'utility:help' }, { id: 'setup', label: 'Setup', icon: 'utility:setup' }, { id: 'bell', label: 'Notifications', icon: 'utility:notification', count: 3 }]} />
      <NavBar appName="Sales" tabs={tabs} current={tab} onSelect={setTab} onClose={(id) => setTabs((t) => t.filter((x) => x.id !== id))} onEdit={() => undefined} />
      <main className="sf-frame-main" id="main-content" tabIndex={-1}>{children}</main>
      <UtilityBar openId={utility} onOpenChange={setUtility} items={[{ id: 'phone', label: 'Phone', icon: 'utility:call', content: <div className="slds-p-around_medium">The phone panel</div> }, { id: 'todo', label: 'Reminders', icon: 'utility:task', badge: 2, content: <div className="slds-p-around_medium">Tasks</div> }]} />
    </div>
  );
}
