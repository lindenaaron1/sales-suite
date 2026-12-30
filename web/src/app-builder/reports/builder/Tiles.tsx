import type { Tile } from '../model/chart';

/** The pictures of the "Display As" tiles, which its icon set does not have. */
const PICTURES: Readonly<Record<string, string>> = {
  bar: 'M3 4h14v3H3zM3 10h18v3H3zM3 16h9v3H3z',
  column: 'M4 10h4v11H4zM10 3h4v18h-4zM16 13h4v8h-4z',
  barStacked: 'M3 4h7v3H3zM11 4h6v3h-6zM3 10h11v3H3zM15 10h6v3h-6zM3 16h4v3H3zM8 16h5v3H8z',
  columnStacked: 'M4 16h4v5H4zM4 10h4v5H4zM10 12h4v9h-4zM10 3h4v8h-4zM16 17h4v4h-4zM16 12h4v4h-4z',
  line: 'M3 17l6-7 5 4 6-9 1.6 1.1L14.4 17l-5.2-4.1-4.7 5.5z',
  donut: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 1 0 8 4 4 0 0 1 0-8z',
  metric: 'M4 6h2.4v12H4zM9 6h7v7h-4.6v2.8H16V18H9v-7h4.6V8.2H9zM18 15.6h2.4V18H18z',
  gauge: 'M12 5A10 10 0 0 0 2 15v3h5v-3a5 5 0 0 1 5-5 5 5 0 0 1 5 5v3h5v-3A10 10 0 0 0 12 5z',
  funnel: 'M3 4h18l-2.4 4H5.400zM6 10h12l-2.200 4H8.200zM9 16h6v4H9z',
  scatter: 'M5 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM10 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM15 12a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM19 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  table: 'M3 4h18v4H3zM3 10h5v3H3zM10 10h11v3H10zM3 15h5v3H3zM10 15h11v3H10z',
};

export interface TilesProps {
  readonly tiles: readonly Tile[];
  readonly value: string;
  readonly onChange: (tile: string) => void;
  readonly labelOf: (tile: Tile) => string;
  /** Why a kind can't be chosen now. */
  readonly refusal?: (tile: Tile) => string | null;
}
export function Tiles({ tiles, value, onChange, labelOf, refusal }: TilesProps) {
  return (
    <fieldset className="slds-form-element">
      <legend className="slds-form-element__label">Display As</legend>
      <div className="rp-tiles">
        {tiles.map((t) => {
          const why = refusal?.(t) ?? null;
          return <button key={t.id} type="button" className="rp-tile" aria-label={labelOf(t)} title={why ?? labelOf(t)} aria-pressed={t.id === value} disabled={why !== null} onClick={() => onChange(t.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={PICTURES[t.id]} /></svg></button>;
        })}
      </div>
    </fieldset>
  );
}
