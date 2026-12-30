import { useRef, useState } from 'react';
import { Accordion, Avatar, Badge, Button, ButtonGroup, ButtonIcon, Card, DropdownMenu, FileCard, FileDrop, HelpText, ICON_NAMES, Icon, Illustration, InlineAlert, MenuButton, Pill, ProgressBar, ProgressIndicator, SortableList, Spinner, Tabs, Tooltip, VerticalNavigation, type IconName, type MenuEntry } from '..';

const MENU: MenuEntry[] = [
  { type: 'header', label: 'Show' }, { id: 'all', label: 'All activities', checked: true }, { id: 'mine', label: 'My activities', checked: false }, { type: 'divider' },
  { id: 'edit', label: 'Edit', icon: 'utility:edit' }, { id: 'off', label: 'Not now', disabled: true }, { id: 'print', label: 'Printable View', rightIcon: 'utility:new_window' }, { id: 'delete', label: 'Delete', destructive: true },
];
const ICONS: IconName[] = ['standard:lead', 'standard:opportunity', 'standard:account', 'standard:contact', 'standard:task', 'standard:event', 'standard:email', 'standard:log_a_call', 'standard:report', 'standard:dashboard', 'action:new_task', 'action:email', 'custom:custom1', 'custom:custom18', 'doctype:pdf', 'doctype:excel', 'utility:edit', 'utility:down'];

export function PartsPage() {
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState('one');
  const [open, setOpen] = useState(['a']);
  const [step, setStep] = useState('2');
  const [order, setOrder] = useState(['First', 'Second', 'Third', 'Fourth']);
  const [nav, setNav] = useState('inbox');
  const [pills, setPills] = useState(['Avery Example', 'Blake Sample']);
  const [menu, setMenu] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  return (
    <div style={{ padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
      <Card title="Buttons">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Button>Neutral</Button><Button variant="brand">Save</Button><Button variant="outline-brand">Outline</Button><Button variant="destructive">Delete</Button><Button variant="text-destructive">Remove</Button><Button variant="success">Done</Button><Button variant="base">Base</Button><Button disabled>Off</Button><Button variant="brand" disabled>Off</Button><Button icon="utility:add">With an icon</Button>
          <ButtonGroup label="Group"><Button>New</Button><Button>Import</Button><MenuButton label="More actions" icon="utility:down" variant="border-filled" items={MENU} onSelect={setChosen} /></ButtonGroup>
          <Button variant="brand" size="large">Large</Button><ButtonIcon icon="utility:settings" label="Settings" /><ButtonIcon icon="utility:settings" label="Bordered" variant="border" /><ButtonIcon icon="utility:filterList" label="Filled" variant="border-filled" selected />
          <button ref={anchor} type="button" className="slds-button slds-button_neutral" aria-haspopup="menu" onClick={() => setMenu(true)}>Own menu</button><DropdownMenu open={menu} anchor={anchor} onClose={() => setMenu(false)} label="Own menu" items={MENU} onSelect={setChosen} />
          <Tooltip content="A short note"><Button id="with-tip">Hover me</Button></Tooltip><HelpText text="What this field is for." />
        </div>
        <output id="chosen">{chosen}</output>
      </Card>
      <Card title="Icons" icon="standard:lead"><div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>{ICONS.map((i) => <Icon key={i} name={i} title={i} />)}</div><p>{Object.values(ICON_NAMES).reduce((a, l) => a + l.length, 0)} bundled</p></Card>
      <Card title="Tabs and sections"><Tabs variant="scoped" value={tab} onChange={setTab} tabs={['one', 'two', 'three'].map((t) => ({ id: t, label: `Tab ${t}`, content: `Content ${t}` }))} /><Accordion open={open} onChange={setOpen} sections={[{ id: 'a', label: 'First section', content: 'Text A' }, { id: 'b', label: 'Second section', content: 'Text B' }]} /></Card>
      <Card title="Progress"><ProgressIndicator showLabels steps={['Upload', 'Map', 'Check', 'Import'].map((l, i) => ({ id: String(i + 1), label: l }))} current={step} onStep={setStep} /><div style={{ height: 24 }} /><ProgressBar value={62} label="Import" /><div style={{ position: 'relative', height: 80 }}><Spinner /></div></Card>
      <Card title="Small parts"><div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}><Badge>Default</Badge><Badge tone="success">Done</Badge><Badge tone="warning">Late</Badge><Badge tone="error">Failed</Badge><Badge tone="inverse">Dark</Badge>{pills.map((p) => <Pill key={p} label={p} icon="standard:contact" onRemove={() => setPills((l) => l.filter((x) => x !== p))} />)}<Avatar name="Avery Example" /><Avatar name="Widget Works" shape="square" /></div><InlineAlert variant="warning">Check the dates first.</InlineAlert><InlineAlert variant="error">Something is missing.</InlineAlert></Card>
      <Card title="Files"><FileCard name="Plan review.pdf" size={245000} date="Dec 11, 2026" actions={[{ id: 'd', label: 'Download' }]} /><FileCard name="Leads.xlsx" size={3400000} /><FileDrop onFiles={() => undefined} /></Card>
      <Card title="Reorder"><SortableList label="Order" items={order} itemId={(x) => x} itemLabel={(x) => x} onReorder={setOrder} render={(x, drag) => <div {...drag.itemProps} className="slds-box slds-box_xx-small" style={{ background: '#fff', marginBottom: 4 }}><span {...drag.handleProps}><Icon name="utility:drag_and_drop" size="x-small" /> {x}</span></div>} /><output id="order">{order.join(',')}</output></Card>
      <Card title="Settings menu"><VerticalNavigation label="Folders" current={nav} onSelect={setNav} sections={[{ id: 's', label: 'Reports', items: [{ id: 'inbox', label: 'Recent', count: 4 }, { id: 'sent', label: 'Created by Me' }] }]} /></Card>
      <Card title="Empty"><Illustration picture="tasks" title="Nothing due today" action={<Button>New Task</Button>}>Be a go-getter, and check back soon.</Illustration></Card>
    </div>
  );
}
