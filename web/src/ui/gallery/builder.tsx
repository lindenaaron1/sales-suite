import { useState } from 'react';
import { BuilderHeader, BuilderToolbar, Button, ButtonGroup, ButtonIcon, CanvasItem, DragArea, DropLine, EmptyRegion, Icon, Input, Panel, PanelResizer, SearchInput, useDraggable, useDroppable } from '..';

const PIECES = ['Accordion', 'Highlights Panel', 'Path', 'Record Detail', 'Related Lists', 'Tabs'];

function Piece({ name }: { readonly name: string }) {
  const { itemProps, handleProps } = useDraggable({ id: `new-${name}`, data: { kind: 'new', name }, label: name });
  return <li><button type="button" {...itemProps} {...handleProps} className="slds-button sf-palette-item"><Icon name="utility:puzzle" size="x-small" />{name}</button></li>;
}
function Placed({ name, on, onSelect, onDelete }: { readonly name: string; readonly on: boolean; readonly onSelect: () => void; readonly onDelete: () => void }) {
  const { itemProps, handleProps } = useDraggable({ id: name, data: { kind: 'move', name }, label: name });
  return <div {...itemProps}><CanvasItem label={name} selected={on} onSelect={onSelect} onDelete={onDelete} handle={handleProps}><div className="slds-card" style={{ padding: 24, margin: 0 }}>{name}</div></CanvasItem></div>;
}

function Canvas({ items, setItems, on, setOn }: { readonly items: string[]; readonly setItems: (f: (l: string[]) => string[]) => void; readonly on: string | null; readonly setOn: (id: string | null) => void }) {
  const { isOver, index, dropProps } = useDroppable({ id: 'main', label: 'Main region', axis: 'y', onDrop: (s, i) => { const { name } = s.data as { name: string }; setItems((l) => { const next = [...l]; const from = next.indexOf(name); const rest = next.filter((x) => x !== name); rest.splice(from >= 0 && from < i ? i - 1 : i, 0, name); return rest; }); } });
  return (
    <div {...dropProps} id="canvas" style={{ padding: 16, minHeight: 200 }}>
      {items.map((n, i) => <div key={n} style={{ marginBottom: 12 }}>{isOver && index === i ? <DropLine /> : null}<Placed name={n} on={on === n} onSelect={() => setOn(n)} onDelete={() => setItems((l) => l.filter((x) => x !== n))} /></div>)}
      {isOver && index === items.length ? <DropLine /> : null}
      {items.length === 0 ? <EmptyRegion over={isOver}>Add Component(s) Here</EmptyRegion> : null}
    </div>
  );
}

export function BuilderPage() {
  const [items, setItems] = useState(['Highlights Panel', 'Tabs']);
  const [on, setOn] = useState<string | null>('Tabs');
  const [left, setLeft] = useState(300);
  const [right, setRight] = useState(326);
  const [find, setFind] = useState('');
  return (
    <DragArea>
      <div className="sf-builder">
        <BuilderHeader name="App Builder" onBack={() => undefined} menus={[{ id: 'pages', label: 'Pages', items: [{ id: 'new', label: 'New Page...' }, { id: 'open', label: 'Open...' }] }]} title="Lead Record Page" onHelp={() => undefined} />
        <BuilderToolbar start={<><ButtonGroup label="Undo and redo"><ButtonIcon icon="utility:undo" label="Undo" variant="border-filled" /><ButtonIcon icon="utility:redo" label="Redo" variant="border-filled" /></ButtonGroup><ButtonGroup label="Clipboard"><ButtonIcon icon="utility:cut" label="Cut" variant="border-filled" /><ButtonIcon icon="utility:copy" label="Copy" variant="border-filled" /><ButtonIcon icon="utility:paste" label="Paste" variant="border-filled" /></ButtonGroup></>} end={<><Button>Activation...</Button><Button variant="brand">Save</Button></>} />
        <div style={{ display: 'flex', minHeight: 0 }}>
          <Panel side="left" title="Components" width={left} resizer={<PanelResizer side="left" width={left} onResize={setLeft} />}><SearchInput label="Search components" placeholder="Search..." value={find} onChange={setFind} /><ul style={{ marginTop: 12 }}>{PIECES.filter((p) => p.toLowerCase().includes(find.toLowerCase())).map((p) => <Piece key={p} name={p} />)}</ul></Panel>
          <div style={{ flex: 1, minWidth: 0, overflow: 'auto', background: 'var(--sf-page)' }}><Canvas items={items} setItems={setItems} on={on} setOn={setOn} /></div>
          <Panel side="right" title={on ?? 'Page'} width={right} resizer={<PanelResizer side="right" width={right} onResize={setRight} />}><Input label="Label" value={on ?? ''} onChange={() => undefined} /></Panel>
        </div>
      </div>
    </DragArea>
  );
}
