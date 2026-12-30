import { useState } from 'react';
import { ActionBar, Button, ButtonGroup, ButtonIcon, Card, GoldStar, ListHeader, MenuButton, Path, RecordField, RecordHeader, Section, StageArrows, Tabs, TimelineGroup, TimelineItem, formatCurrency, formatDate, telHref, DataTable, type Sort } from '..';
import { Frame } from './frame';
import { columns } from './data';
import { STATUSES, leads } from './sample';

export function RecordPage() {
  const [stage, setStage] = useState('Nurturing');
  const [tab, setTab] = useState('details');
  const [side, setSide] = useState('activity');
  const [open, setOpen] = useState({ info: true, more: true, upcoming: true, call: true, mail: false });
  const flip = (k: keyof typeof open) => (): void => setOpen((o) => ({ ...o, [k]: !o[k] }));
  return (
    <Frame current="leads">
      <RecordHeader icon="standard:lead" objectLabel="Lead" title="Avery Example" afterTitle={<GoldStar />}
        actions={<ActionBar visible={3} actions={['Follow', 'New Task', 'Edit', 'Convert', 'Delete', 'Clone'].map((label) => ({ id: label, label, onSelect: () => undefined }))} />}
        fields={[{ id: 'a', label: 'Company', value: 'Widget Works' }, { id: 'b', label: 'Phone (2)', value: <a href={telHref('5555550100') ?? undefined}>(555) 555-0100</a> }, { id: 'c', label: 'Email', value: <a href="mailto:avery@example.com">avery@example.com</a> }, { id: 'd', label: 'Lead Status', value: stage }, { id: 'e', label: 'Order Value', value: formatCurrency(1234567) }]} />
      <div style={{ height: 12 }} />
      <Path stages={STATUSES.map((s) => ({ id: s, label: s, outcome: s === 'Qualified' ? 'won' : s === 'Unqualified' ? 'lost' : undefined }))} current={stage} onAdvance={setStage} fieldLabel="Status" details={(s) => <p>Key fields and guidance for {s}</p>} />
      <div style={{ height: 12 }} />
      <StageArrows stages={['Prospecting', 'Proposal', 'Negotiation', 'Closed'].map((s) => ({ id: s, label: s }))} current="Proposal" onPick={() => undefined} />
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12, marginTop: 12 }}>
        <Card flush>
          <div className="slds-p-horizontal_medium slds-p-bottom_medium">
            <Tabs value={tab} onChange={setTab} tabs={[{ id: 'related', label: 'Related', content: 'Related lists' }, { id: 'details', label: 'Details', content: (
              <>
                <Section title="Lead Information" open={open.info} onToggle={flip('info')}><div className="slds-grid slds-gutters slds-wrap">
                  <div className="slds-col slds-size_1-of-2"><RecordField label="Name" onEdit={() => undefined}>Avery Example</RecordField><RecordField label="Company" onEdit={() => undefined}>Widget Works</RecordField></div>
                  <div className="slds-col slds-size_1-of-2"><RecordField label="Order Value" helpText="From the last order." onEdit={() => undefined}>{formatCurrency(1234567)}</RecordField><RecordField label="Due" onEdit={() => undefined} changed>{formatDate('2027-03-09')}</RecordField></div>
                </div></Section>
                <Section title="Additional Information" open={open.more} onToggle={flip('more')}><RecordField label="Description">A made-up lead.</RecordField></Section>
              </>
            ) }]} />
          </div>
        </Card>
        <Card flush>
          <div className="slds-p-horizontal_medium slds-p-bottom_medium">
            <Tabs value={side} onChange={setSide} tabs={[{ id: 'activity', label: 'Activity', content: (
              <>
                <ButtonGroup label="New activity"><Button icon="utility:email">Email</Button><Button icon="utility:task">New Task</Button><MenuButton label="More" icon="utility:down" variant="border-filled" items={[{ id: 'x', label: 'New Event' }]} /></ButtonGroup>
                <div style={{ height: 12 }} />
                <TimelineGroup title="Upcoming & Overdue" open={open.upcoming} onToggle={flip('upcoming')} empty="No activities to show."><TimelineItem kind="task" subject="Send the proposal" date="Overdue" overdue expanded={false} onToggle={() => undefined} onComplete={() => undefined} line="You have an upcoming task" actions={[{ id: 'e', label: 'Edit' }]} /></TimelineGroup>
                <TimelineGroup title="December • 2026" note="This Month" open onToggle={() => undefined}>
                  <TimelineItem kind="call" subject="Call" date="Dec 14" expanded={open.call} onToggle={flip('call')} line="You logged a call with Avery Example" actions={[{ id: 'e', label: 'Edit' }]}>Left a message about the plan review.</TimelineItem>
                  <TimelineItem kind="email" subject="Plan review" date="Dec 11" expanded={open.mail} onToggle={flip('mail')} line="You sent an email to Avery Example">Text</TimelineItem>
                </TimelineGroup>
              </>
            ) }, { id: 'chatter', label: 'Notes', content: 'Notes' }]} />
          </div>
        </Card>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><Button size="large" variant="brand">Next lead</Button><ButtonIcon icon="utility:settings" label="Settings" variant="border-filled" /></div>
    </Frame>
  );
}

export function ListPage() {
  const [rows] = useState(() => leads(2000));
  const [sort, setSort] = useState<Sort | null>({ column: 'name', direction: 'asc' });
  const [selected, setSelected] = useState<string[]>([]);
  const [pinned, setPinned] = useState(false);
  return (
    <Frame current="leads">
      <div className="slds-card" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
        <ListHeader icon="standard:lead" objectLabel="Leads" title="All Open Leads" pinned={pinned} onPin={() => setPinned(true)} lists={[{ type: 'header', label: 'Recent List Views' }, { id: 'a', label: 'All Open Leads', checked: true }, { id: 'b', label: 'My Leads' }]}
          status={`${rows.length} items • Sorted by Name • Updated a few seconds ago`} actions={<ButtonGroup label="List actions"><Button>New</Button><Button>Import</Button></ButtonGroup>}
          controls={<><ButtonIcon icon="utility:settings" label="List View Controls" variant="border-filled" more /><ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" /><ButtonIcon icon="utility:edit" label="Edit List" variant="border-filled" /><ButtonIcon icon="utility:filterList" label="Show filters" variant="border-filled" /></>} />
        <div style={{ flex: 1, minHeight: 0 }}><DataTable label="All Open Leads" height="100%" rows={rows} rowId={(l) => l.id} columns={columns(STATUSES)} sort={sort} onSort={setSort} selected={selected} onSelectedChange={setSelected} rowNumbers rowActions={() => [{ id: 'edit', label: 'Edit' }, { id: 'delete', label: 'Delete' }]} /></div>
      </div>
    </Frame>
  );
}
