import { useState, type ReactNode } from 'react';
import { SearchInput, useDraggable, VerticalNavigation } from '../../../ui';
import type { Dragged } from './SectionCanvas';

export interface Tile {
  readonly id: string;
  readonly label: string;
  readonly data: Dragged;
  /** On the layout already: grey, and it can't be dragged. */
  readonly used?: boolean;
  readonly tip?: string;
  /** "Section" and "Blank Space" stay in front and are always found. */
  readonly special?: boolean;
}
export interface Category {
  readonly id: string;
  readonly label: string;
  readonly tiles: readonly Tile[];
  /** Instead of tiles, for what is kept elsewhere. */
  readonly note?: ReactNode;
}
interface TroughProps {
  readonly categories: readonly Category[];
  /** Enter puts a tile on the layout without dragging. */
  readonly onAdd: (data: Dragged) => void;
}

/** The palette above the layout: categories at the left, four tiles in a row at the right. */
export function Trough({ categories, onAdd }: TroughProps) {
  const [at, setAt] = useState(categories[0]!.id);
  const [find, setFind] = useState('');
  const category = categories.find((c) => c.id === at) ?? categories[0]!;
  const words = find.trim().toLowerCase();
  const tiles = category.tiles.filter((t) => t.special || !words || t.label.toLowerCase().includes(words) || t.tip?.toLowerCase().includes(words));
  return (
    <aside className="ob-trough" aria-label="Palette">
      {categories.length > 1 ? <div className="ob-trough-menu"><VerticalNavigation label="Categories" current={category.id} onSelect={setAt} sections={[{ id: 'all', items: categories.map(({ id, label }) => ({ id, label })) }]} /></div> : null}
      <div className="ob-trough-tiles">
        <div className="ob-trough-find"><SearchInput label="Quick Find" placeholder={`Quick Find: ${category.label}`} value={find} onChange={setFind} /></div>
        {category.note ? <p>{category.note}</p> : tiles.length ? <ul>{tiles.map((t) => <TileItem key={t.id} tile={t} onAdd={() => onAdd(t.data)} />)}</ul> : <p className="lb-weak">Nothing matches.</p>}
      </div>
    </aside>
  );
}

function TileItem({ tile, onAdd }: { readonly tile: Tile; readonly onAdd: () => void }) {
  const { itemProps, handleProps } = useDraggable<Dragged>({ id: `tile ${tile.id}`, label: tile.label, data: tile.data }, tile.used);
  return (
    <li>
      <button type="button" {...handleProps} data-dnd-handle="" ref={itemProps.ref} className={tile.special ? 'ob-tile ob-tile_special' : 'ob-tile'} aria-disabled={tile.used || undefined} aria-label={tile.used ? `${tile.label}, on the layout` : tile.label} title={tile.tip}
        onClick={(e) => { if (e.detail === 0 && !tile.used) onAdd(); }}>{tile.label}</button>
    </li>
  );
}
