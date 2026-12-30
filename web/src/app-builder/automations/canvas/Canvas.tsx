import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ButtonIcon, cx, useDroppable } from '../../../ui';
import { useEditor } from '../editor/context';
import { findElement, labelOf, START, text } from '../model/body';
import { canEndAt, insertElement, leadTo, removeFaultPath, type Place } from '../model/edit';
import { newElement, TOOLS, type Tool } from '../model/kinds';
import { targetOf } from '../model/slots';
import { AddMenu } from './AddMenu';
import { ElementCard, StartCard, startHeight, startLines, type CardActions } from './Cards';
import { CARD, layoutFlow, type DrawnAdd, type DrawnEnd, type Point } from './layout';

export interface DraggedTool { readonly kind: 'flow element'; readonly tool: string }
const isTool = (data: unknown): data is DraggedTool => typeof data === 'object' && data !== null && (data as DraggedTool).kind === 'flow element';

export type ProblemMarks = ReadonlyMap<string, 'error' | 'warning'>;
export interface FlowCanvasProps {
  readonly marks: ProblemMarks;
  readonly onDelete: (names: readonly string[]) => void;
  readonly onOpenScreen: (name: string) => void;
  /** The element an error or a search points to; the canvas scrolls there. A new number each time. */
  readonly show: { readonly name: string; readonly at: number } | null;
}
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5];

export function FlowCanvas({ marks, onDelete, onOpenScreen, show }: FlowCanvasProps) {
  const { body, state, dispatch, scope } = useEditor();
  const canEdit = state.readOnly === null;
  const lines = useMemo(() => startLines(body, scope.objectLabel), [body, scope.objectLabel]);
  const drawing = useMemo(() => layoutFlow(body, { startHeight: startHeight(lines.length), openFaults: new Set(state.openFault ? [state.openFault] : []) }), [body, lines.length, state.openFault]);
  const [zoom, setZoom] = useState(1);
  const [adding, setAdding] = useState<Pick<DrawnAdd, 'id' | 'place' | 'rejoin'> & { readonly atEnd: boolean } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const view = useRef<HTMLDivElement | null>(null);
  const zoomed = useRef(zoom);
  zoomed.current = zoom;

  const fit = (): void => {
    const el = view.current;
    if (!el) return;
    const next = Math.max(0.2, Math.min(1, (el.clientWidth - 24) / drawing.width, (el.clientHeight - 24) / drawing.height));
    setZoom(next);
    requestAnimationFrame(() => el.scrollTo({ left: (drawing.width * next - el.clientWidth) / 2, top: 0 }));
  };
  // Opens with the Start element in the middle at the top.
  useEffect(() => {
    const el = view.current;
    const start = drawing.nodes.find((n) => n.name === START);
    if (el && start) el.scrollTo({ left: start.x - el.clientWidth / 2, top: 0 });
    // Only once: after that the person moves the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The panel that opens for the chosen element makes the canvas narrower and could cover it.
  const only = state.selected.length === 1 ? state.selected[0]! : null;
  useEffect(() => {
    if (only !== null) view.current?.querySelector(`[data-element="${only}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [only]);
  useEffect(() => {
    const el = view.current;
    const node = show && drawing.nodes.find((n) => n.name === show.name);
    if (el && node) el.scrollTo({ left: node.x * zoomed.current - el.clientWidth / 2, top: node.y * zoomed.current - el.clientHeight / 3, behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);
  const step = (by: 1 | -1): void => setZoom((z) => (by > 0 ? ZOOMS.find((s) => s > z + 0.001) : [...ZOOMS].reverse().find((s) => s < z - 0.001)) ?? z);

  const add = (tool: Tool, place: Place): void => {
    const element = newElement(body, tool);
    const name = text(element.node['name']);
    dispatch({ type: 'edit', body: insertElement(body, place, element), select: name });
    setAdding(null);
    if (tool.id === 'Screen') onOpenScreen(name);
  };
  const actions: CardActions = {
    onSelect: (name, more) => dispatch(more && name !== START ? { type: 'toggle', name } : { type: 'select', names: [name] }),
    onOpen: (name) => { if (findElement(body, name)?.kind === 'screens') onOpenScreen(name); else dispatch({ type: 'select', names: [name] }); },
    onCopy: (name) => dispatch({ type: 'copy', names: state.selected.includes(name) ? state.selected : [name] }),
    onDelete: (name) => onDelete([name]),
    onFault: (name, on) => dispatch(on ? { type: 'openFault', name } : state.openFault === name ? { type: 'openFault', name: null } : { type: 'edit', body: removeFaultPath(body, name) }),
  };
  const lasso = useLasso(view, zoom, (from, to) => {
    const names = drawing.nodes.filter((n) => n.name !== START && n.x + CARD.width / 2 > from.x && n.x - CARD.width / 2 < to.x && n.y + CARD.height > from.y && n.y < to.y).map((n) => n.name);
    dispatch({ type: 'select', names });
  });
  const labelFor = (name: string): string => { const e = findElement(body, name); return e ? labelOf(e.node) : name; };
  const ends = new Set(drawing.ends.map((e) => e.id));
  return (
    <div className="fb-canvas-frame">
      <div ref={view} className="fb-canvas" role="region" aria-label="Automation canvas" {...lasso.props}>
        <div className="fb-canvas-size" style={{ width: drawing.width * zoom, height: drawing.height * zoom }}>
          <div className="fb-canvas-page" style={{ width: drawing.width, height: drawing.height, transform: `scale(${zoom})` }}>
            <svg width={drawing.width} height={drawing.height} className="fb-lines" aria-hidden="true">{drawing.lines.map((l) => <path key={l.id} d={pathOf(l.points)} className={l.fault ? 'fb-line fb-line_fault' : 'fb-line'} />)}</svg>
            {drawing.nodes.map((n) => {
              if (n.name === START) return <StartCard key={n.name} x={n.x} y={n.y} selected={state.selected.includes(START)} problem={marks.get(START) ?? null} lines={lines} onSelect={actions.onSelect} />;
              const element = findElement(body, n.name);
              return element ? <ElementCard key={n.name} element={element} x={n.x} y={n.y} selected={state.selected.includes(n.name)} problem={marks.get(n.name) ?? null} openFault={state.openFault === n.name} {...actions} /> : null;
            })}
            {drawing.labels.map((l) => (l.text ? <span key={l.id} className={cx('fb-label', l.fault && 'fb-label_fault')} style={{ left: l.x, top: l.y }} title={l.text}>{l.text}</span> : null))}
            {drawing.ends.map((e) => <End key={e.id} end={e} label={e.target ? labelFor(e.target) : ''} canEdit={canEdit} onShow={() => e.target && dispatch({ type: 'select', names: [e.target] })} onCut={() => dispatch({ type: 'edit', body: leadTo(body, e.place, e.rejoin) })} />)}
            {canEdit ? drawing.adds.map((a) => <Plus key={a.id} add={a} open={adding?.id === a.id} onDrop={(tool) => add(tool, a.place)} onOpen={(el) => { anchor.current = el; setAdding({ place: a.place, id: a.id, rejoin: a.rejoin, atEnd: ends.has(a.id) || a.place.every((ref) => targetOf(body, ref) === null && ref.slot !== 'nextValueConnector') }); }} />) : null}
            {drawing.loose ? <strong className="fb-loose" style={{ left: drawing.loose.x, top: drawing.loose.y - 28 }}>Not connected</strong> : null}
            {lasso.box ? <div className="fb-lasso" style={{ left: lasso.box.from.x, top: lasso.box.from.y, width: lasso.box.to.x - lasso.box.from.x, height: lasso.box.to.y - lasso.box.from.y }} /> : null}
          </div>
        </div>
      </div>
      <div className="fb-zoom" role="group" aria-label="Zoom">
        <ButtonIcon icon="utility:dash" label="Zoom Out" variant="border-filled" disabled={zoom <= ZOOMS[0]!} onClick={() => step(-1)} />
        <ButtonIcon icon="utility:expand_all" label="Zoom to Fit" variant="border-filled" onClick={fit} />
        <ButtonIcon icon="utility:add" label="Zoom In" variant="border-filled" disabled={zoom >= ZOOMS.at(-1)!} onClick={() => step(1)} />
        <span className="fb-zoom-now">{Math.round(zoom * 100)}%</span>
      </div>
      {adding ? <AddMenu anchor={anchor} place={adding.place} atEnd={adding.atEnd} onClose={() => setAdding(null)} onAdd={add} onPaste={(place) => { dispatch({ type: 'paste', place }); setAdding(null); }}
        onEnd={canEndAt(body, adding.place) ? (place) => { dispatch({ type: 'edit', body: leadTo(body, place, null) }); setAdding(null); } : null}
        onConnect={(place, target) => { dispatch({ type: 'edit', body: leadTo(body, place, target, adding.rejoin !== target) }); setAdding(null); }} /> : null}
    </div>
  );
}

const pathOf = (points: readonly Point[]): string => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

function Plus({ add, open, onOpen, onDrop }: { readonly add: DrawnAdd; readonly open: boolean; readonly onOpen: (el: HTMLElement) => void; readonly onDrop: (tool: Tool) => void }) {
  const { isOver, ready, dropProps } = useDroppable({ id: `place ${add.id}`, label: 'a place in the automation', accepts: isTool, onDrop: (source) => { const tool = TOOLS.find((t) => t.id === (source.data as DraggedTool).tool); if (tool) onDrop(tool); } });
  return (
    <span {...dropProps} className={cx('fb-plus', ready && 'fb-plus_ready', isOver && 'fb-plus_over', open && 'fb-plus_open')} style={{ left: add.x, top: add.y }}>
      <button type="button" aria-label="Add Element" aria-haspopup="dialog" aria-expanded={open} data-place={add.id} onClick={(e) => { e.stopPropagation(); onOpen(e.currentTarget); }}>+</button>
    </span>
  );
}

function End({ end, label, canEdit, onShow, onCut }: { readonly end: DrawnEnd; readonly label: string; readonly canEdit: boolean; readonly onShow: () => void; readonly onCut: () => void }) {
  if (end.kind === 'end') {
    return (
      <span className="fb-end" style={{ left: end.x, top: end.y }}>
        <span aria-hidden="true" />End
        {canEdit && end.rejoin ? <ButtonIcon icon="utility:close" label="Delete End" title="Delete End: this path goes on with the others" size="xx-small" onClick={(e) => { e.stopPropagation(); onCut(); }} /> : null}
      </span>
    );
  }
  return (
    <span className="fb-goto" style={{ left: end.x, top: end.y }}>
      <button type="button" className="slds-truncate" title={`Goes to ${label}`} onClick={(e) => { e.stopPropagation(); onShow(); }}>{label}</button>
      {canEdit ? <ButtonIcon icon="utility:close" label={`Remove the connection to ${label}`} size="xx-small" onClick={(e) => { e.stopPropagation(); onCut(); }} /> : null}
    </span>
  );
}

/** Drag over the empty canvas chooses every element in the box; a click there chooses none. */
function useLasso(view: { readonly current: HTMLDivElement | null }, zoom: number, choose: (from: Point, to: Point) => void) {
  const [box, setBox] = useState<{ readonly from: Point; readonly to: Point } | null>(null);
  const start = useRef<Point | null>(null);
  const at = (e: ReactPointerEvent): Point => {
    // From the drawing's own corner: a flow smaller than the canvas stands in its middle.
    const r = view.current!.querySelector('.fb-canvas-page')!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  const span = (a: Point, b: Point) => ({ from: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, to: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } });
  return {
    box,
    props: {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || (e.target as Element).closest('button, a, .fb-card, .fb-goto') !== null) return;
        // A press on the scroll bars is no choice.
        const r = view.current!.getBoundingClientRect();
        if (e.clientX - r.left > view.current!.clientWidth || e.clientY - r.top > view.current!.clientHeight) return;
        start.current = at(e);
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: ReactPointerEvent) => { if (start.current) setBox(span(start.current, at(e))); },
      onPointerUp: (e: ReactPointerEvent) => {
        if (!start.current) return;
        const { from, to } = span(start.current, at(e));
        start.current = null;
        setBox(null);
        choose(from, to);
      },
      onPointerCancel: () => { start.current = null; setBox(null); },
    },
  };
}
