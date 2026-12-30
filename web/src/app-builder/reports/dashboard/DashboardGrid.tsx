import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { DashboardResult } from '../../../../../packages/platform/src/api';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { ButtonIcon, type PaletteName } from '../../../ui';
import { paletteOf } from '../model/chart';
import { gridColumns, settle, widgetKind, widgetsOf, type Place, type Widget } from '../model/dashboard';
import { pulled, stacked, type Edge } from './place';
import { chosenCriteria } from '../model/drill';
import { WidgetCard } from './WidgetCard';

export const ROW_HEIGHT = 40;
const GAP = 8;
export const heightOf = (rows: number): number => rows * ROW_HEIGHT + (rows - 1) * GAP;

export interface GridEditing {
  readonly selected: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onPlace: (id: string, place: Place) => void;
  readonly onEdit: (id: string) => void;
  readonly onRemove: (id: string) => void;
}
export interface DashboardGridProps {
  /** The dashboard's design. */
  readonly body: JsonObject;
  /** Its numbers, or null while they are on their way. */
  readonly components: DashboardResult['components'] | null;
  readonly asOf?: string | null;
  readonly loading?: boolean;
  readonly onRefresh?: () => void;
  readonly onExpand?: (id: string) => void;
  /** The choice of each of the dashboard's filters. */
  readonly chosen?: readonly (number | null)[];
  /** Left out, the widgets stand still. */
  readonly editing?: GridEditing;
  /** The widgets one under the other, for a narrow place. Not together with `editing`. */
  readonly narrow?: boolean;
}

/** The widgets of a dashboard on its grid. In the builder they are dragged and pulled at their edges. */
export function DashboardGrid({ body, components, asOf = null, loading = false, onRefresh, onExpand, chosen = [], editing, narrow = false }: DashboardGridProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const [moving, setMoving] = useState<{ readonly id: string; readonly place: Place } | null>(null);
  const [resizing, setResizing] = useState<string | null>(null);
  const columns = gridColumns(body);
  const all = narrow ? stacked(widgetsOf(body), columns) : widgetsOf(body);
  const shown = moving ? settle(all, moving.id, moving.place, columns) : all;
  const palette: PaletteName = paletteOf(text(body['palette']), 'dashboard');
  const theme = text(body['theme'])?.toLowerCase() === 'dark' ? 'dark' : 'light';
  const rows = Math.max(1, ...shown.map((w) => w.place.row + w.place.height));

  const drag = (widget: Widget, edge: Edge) => (e: ReactPointerEvent): void => {
    if (!editing || e.button !== 0 || (edge === 'move' && (e.target as Element).closest('button, a, .rp-size'))) return;
    e.stopPropagation();
    editing.onSelect(widget.id);
    const width = (box.current?.getBoundingClientRect().width ?? 0) + GAP;
    const from = { x: e.clientX, y: e.clientY, scroll: scrollOf(box.current) };
    let place = widget.place;
    const move = (m: PointerEvent): void => {
      const next = pulled(widget.place, edge, Math.round((m.clientX - from.x) / (width / columns)), Math.round((m.clientY - from.y + scrollOf(box.current) - from.scroll) / (ROW_HEIGHT + GAP)), columns);
      if (next.column === place.column && next.row === place.row && next.width === place.width && next.height === place.height) return;
      place = next;
      setMoving({ id: widget.id, place });
    };
    const stop = (keep: boolean) => (): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', esc, true);
      setMoving(null);
      if (keep && place !== widget.place) editing.onPlace(widget.id, place);
    };
    const [up, cancel] = [stop(true), stop(false)];
    const esc = (k: globalThis.KeyboardEvent): void => { if (k.key === 'Escape') cancel(); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', esc, true);
  };
  // The arrows move the widget, and after the space bar they resize it.
  const key = (widget: Widget) => (e: KeyboardEvent): void => {
    if (!editing || e.target !== e.currentTarget) return;
    if (e.key === ' ') { e.preventDefault(); setResizing(resizing === widget.id ? null : widget.id); return; }
    if (e.key === 'Enter') { e.preventDefault(); editing.onEdit(widget.id); return; }
    if (e.key === 'Delete') { e.preventDefault(); editing.onRemove(widget.id); return; }
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by) return;
    e.preventDefault();
    editing.onPlace(widget.id, pulled(widget.place, resizing === widget.id ? 'se' : 'move', by[0]!, by[1]!, columns));
  };

  return (
    <div ref={box} className={editing ? 'rp-grid rp-grid_edit' : 'rp-grid'} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, ${ROW_HEIGHT}px)` }}>
      {shown.map((w) => {
        const { column, row, width, height } = w.place;
        const title = text(w.raw['title']) ?? text(w.raw['header']) ?? (widgetKind(w.raw) === 'text' ? 'Text' : widgetKind(w.raw) === 'image' ? 'Image' : 'Widget');
        return (
          <div key={w.id} style={{ display: 'grid', position: 'relative', minWidth: 0, minHeight: 0, gridColumn: `${column + 1} / span ${width}`, gridRow: `${row + 1} / span ${height}` }}
            {...(editing && {
              tabIndex: 0, role: 'group', 'aria-roledescription': 'widget', 'aria-label': `${title}, column ${column + 1}, row ${row + 1}, ${width} wide, ${height} high${resizing === w.id ? ', resizing' : ''}`,
              onPointerDown: drag(w, 'move'), onKeyDown: key(w), onFocus: () => editing.onSelect(w.id), onDoubleClick: () => editing.onEdit(w.id),
            })}
            className={editing ? 'rp-place' : undefined} data-picked={editing?.selected === w.id || undefined} data-moving={moving?.id === w.id || undefined}>
            <WidgetCard raw={w.raw} only={chosenCriteria(body, w.raw, chosen)} answer={components?.[w.id]} palette={palette} theme={theme} height={heightOf(height)} asOf={asOf} loading={loading} onRefresh={editing ? undefined : onRefresh} onExpand={editing || !onExpand || widgetKind(w.raw) !== 'report' ? undefined : () => onExpand(w.id)}
              tools={editing ? <><ButtonIcon icon="utility:edit" size="small" label={`Edit ${title}`} onClick={() => editing.onEdit(w.id)} /><ButtonIcon icon="utility:close" size="small" label={`Delete ${title}`} onClick={() => editing.onRemove(w.id)} /></> : undefined} />
            {editing ? (['n', 's', 'w', 'e', 'se'] as const).map((edge) => <span key={edge} className={`rp-size rp-size_${edge}`} aria-hidden="true" onPointerDown={drag(w, edge)} />) : null}
          </div>
        );
      })}
    </div>
  );
}

const scrollOf = (el: HTMLElement | null): number => el?.closest('.rp-dash-body')?.scrollTop ?? 0;
