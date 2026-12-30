import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type ReactNode } from 'react';
import { PageRenderer, type EditedRegion, type PageEditHooks } from '../../../sales';
import { ButtonIcon, CanvasItem, cx, DropLine, EmptyRegion, Icon, InlineAlert, Spinner, useDraggable, useDroppable } from '../../../ui';
import { isSwitchedOn, isVisible, type Design, type PageBody, type ResolvedPage, type VisibilityRule } from '../../engine';
import { useDesigns, useSession } from '../../frame/context';
import type { Preview } from './preview';
import type { EditorAction, EditorState } from './state';
import { accepts, canAdd, dropped, nameOfItem, type Dragged } from './tree';

/** The width a page has on a common desktop screen. "Shrink To View" makes this fit. */
const DESKTOP_WIDTH = 1280;
export type Zoom = 'shrink' | 'full';

export interface CanvasProps {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  /** The page without the changes on the canvas: its ids and dates. */
  readonly design: Design<PageBody>;
  readonly preview: Preview | null;
  readonly previewError: string | null;
  readonly actions: ResolvedPage['actions'];
  readonly fieldLabel: (field: string) => string;
  readonly zoom: Zoom;
  readonly readOnly: boolean;
}

/** The page as people will see it, with a frame around every component and a place to drop into every region. */
export function Canvas({ state, dispatch, design, preview, previewError, actions, fieldLabel, zoom, readOnly }: CanvasProps) {
  const { body } = state.now;
  const [scale, box] = useScale(zoom);
  const resolved = useMemo<ResolvedPage | null>(
    () => preview && { ...preview, actions: merged(preview.actions, actions), page: { ...design, body } },
    [preview, actions, design, body],
  );
  const { selected, target, open } = state;
  const { user } = useSession();
  const flows = useDesigns('flow').data;
  const record = preview?.record?.values ?? null;
  const hooks = useMemo<PageEditHooks>(() => {
    const permissions = new Set(user.permissions);
    const frame = (id: string, rule: VisibilityRule | null, drawn: ReactNode, again: boolean, isOff = false): ReactNode => (
      <Placed id={id} onDuplicate={again && !readOnly ? () => dispatch({ type: 'duplicate', id }) : null} label={nameOfItem(body, id, fieldLabel)} hidden={isOff ? 'Switched off: nobody sees it on the page' : !isVisible(rule, { record, user, permissions, formFactor: 'Large' }) ? 'Hidden for the record on the canvas, by its filters' : null} isOff={isOff} selected={selected === id} dispatch={dispatch} readOnly={readOnly}>{drawn}</Placed>
    );
    return {
      component: ({ component }, drawn) => frame(component.identifier, component.visibilityRule, drawn, canAdd(body, component.componentName), !isSwitchedOn(component)),
      field: ({ field }, drawn) => frame(field.identifier, field.visibilityRule, drawn, false),
      region: (region, drawn) => <Region region={region} body={body} dispatch={dispatch} readOnly={readOnly} chosen={target?.region === region.name}>{drawn}</Region>,
      openPart: (owner) => open[owner.identifier],
      onOpenPart: (owner, part) => dispatch({ type: 'open', owner: owner.identifier, part: part.identifier }),
      flowLabel: (name) => flows?.find((f) => f.name === name)?.label,
    };
  }, [body, selected, target, open, dispatch, fieldLabel, readOnly, record, user, flows]);
  return (
    <div className="lb-canvas" ref={box} data-scale={scale} onClick={() => dispatch({ type: 'select', id: null })}>
      {previewError ? <InlineAlert variant="error">The page could not be shown with a record: {previewError}</InlineAlert> : null}
      {/* An area of its own, so the page has the app's look inside the builder's older one. */}
      {resolved ? <div className="sf-area lb-canvas-page" style={{ zoom: scale, minWidth: DESKTOP_WIDTH, '--lb-unzoom': 1 / scale } as CSSProperties}><Drawn resolved={resolved} mode="edit" hooks={hooks} /></div> : previewError ? null : <div className="lb-wait"><Spinner label="Drawing the page" /></div>}
    </div>
  );
}

// Every move of a drag draws the canvas again; the page itself only when it changed.
const Drawn = memo(PageRenderer);

/** The server's own words for an action win; the others are actions this page did not use before. */
const merged = (first: ResolvedPage['actions'], others: ResolvedPage['actions']): ResolvedPage['actions'] => {
  const known = new Set(first.map((a) => a.name));
  return [...first, ...others.filter((a) => !known.has(a.name))];
};

function useScale(zoom: Zoom): [number, (el: HTMLDivElement | null) => void] {
  const [width, setWidth] = useState(DESKTOP_WIDTH);
  const watching = useRef<ResizeObserver | null>(null);
  useEffect(() => () => watching.current?.disconnect(), []);
  const box = useRef((el: HTMLDivElement | null) => {
    watching.current?.disconnect();
    if (!el) return;
    watching.current = new ResizeObserver(([entry]) => { if (entry) setWidth(entry.contentRect.width); });
    watching.current.observe(el);
  });
  return [zoom === 'full' ? 1 : Math.max(0.25, Math.min(1, Math.floor((width / DESKTOP_WIDTH) * 100) / 100)), box.current];
}

interface PlacedProps {
  readonly id: string;
  readonly label: string;
  /** Why people don't see it; null when they do. */
  readonly hidden: string | null;
  readonly isOff: boolean;
  readonly selected: boolean;
  readonly readOnly: boolean;
  readonly dispatch: Dispatch<EditorAction>;
  /** Null when the page may hold it only once. */
  readonly onDuplicate: (() => void) | null;
  readonly children: ReactNode;
}
function Placed({ id, label, hidden, isOff, selected, readOnly, dispatch, onDuplicate, children }: PlacedProps) {
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id, data: { kind: 'placed', id }, label }, readOnly);
  const own = useRef<HTMLElement | null>(null);
  useEffect(() => { if (selected) own.current?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  const { ref } = itemProps;
  return (
    <div {...itemProps} ref={(el: HTMLElement | null) => { own.current = el; ref(el); }} className={cx('lb-placed', dragging && 'lb-placed_moving', isOff && 'lb-placed_off')} data-item={id}>
      <CanvasItem label={label} selected={selected} handle={readOnly ? undefined : handleProps} onSelect={() => dispatch({ type: 'select', id })} onDelete={readOnly ? undefined : () => dispatch({ type: 'remove', id })}>{children}</CanvasItem>
      {selected && onDuplicate ? <span className="lb-duplicate"><ButtonIcon icon="utility:copy" size="small" variant="bare-inverse" label={`Duplicate ${label}`} onClick={(e) => { e.stopPropagation(); onDuplicate(); }} /></span> : null}
      {hidden ? <span className="lb-hidden-badge"><Icon name="utility:hide" size="xx-small" title={hidden} /></span> : null}
    </div>
  );
}

/** The lists in the property pane drag their rows in the same DragArea; those don't belong on the page. */
const isDragged = (data: unknown): data is Dragged => typeof data === 'object' && data !== null && 'kind' in data;

function Region({ region, body, dispatch, readOnly, chosen, children }: { readonly region: EditedRegion; readonly body: PageBody; readonly dispatch: Dispatch<EditorAction>; readonly readOnly: boolean; readonly chosen: boolean; readonly children: readonly ReactNode[] }) {
  const { isOver, index, ready, dropProps } = useDroppable({
    id: region.name, label: region.label, axis: 'y', accepts: (data) => !readOnly && isDragged(data) && accepts(body, region, data),
    onDrop: (source, to) => { const { body: next, select } = dropped(body, region.name, to, source.data as Dragged); dispatch({ type: 'edit', body: next, select }); },
  });
  const line = (at: number): ReactNode => (isOver && index === at ? <DropLine /> : null);
  return (
    <div {...dropProps} className={cx('lb-region', region.kind !== 'fields' && 'dl-stack', ready && 'lb-region_ready', chosen && 'lb-region_chosen')}
      onClick={children.length || readOnly ? undefined : (e) => { e.stopPropagation(); dispatch({ type: 'target', region: region.name }); }}>
      {children.map((child, i) => <div key={region.items[i]?.componentInstance?.identifier ?? region.items[i]?.fieldInstance?.identifier ?? i} className="lb-region-row">{line(i)}{child}</div>)}
      {children.length ? line(children.length) : <EmptyRegion over={isOver}>{region.kind === 'fields' ? 'Add Fields Here' : 'Add Component(s) Here'}</EmptyRegion>}
    </div>
  );
}
