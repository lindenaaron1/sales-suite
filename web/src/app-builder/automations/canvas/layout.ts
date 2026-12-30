import type { JsonObject } from '../../engine';
import { START } from '../model/body';
import { planFlow, type PlannedFork, type PlannedLoop, type PlannedPath } from '../model/plan';
import type { Place, SlotRef } from '../model/slots';

export const CARD = { width: 236, height: 56 } as const;
export const START_WIDTH = 320;
/** Between one card and the next: room for the line, its + and its label. */
const GAP = 76;
const LANE_GAP = 48;
/** The height of the piece where branches spread out or come together. */
const SPREAD = 28;
const END = { end: 40, goto: 28 } as const;
const MARGIN = 48;

export interface Point { readonly x: number; readonly y: number }
/** `x` is the middle of the card, `y` its top. */
export interface DrawnNode extends Point { readonly name: string }
export interface DrawnLine { readonly id: string; readonly points: readonly Point[]; readonly fault: boolean }
/** `rejoin`: where the other branches go on, when this one stops here. */
export interface DrawnAdd extends Point { readonly id: string; readonly place: Place; readonly rejoin: string | null }
export interface DrawnLabel extends Point { readonly id: string; readonly text: string; readonly fault: boolean }
/** `end`: nothing follows. `goto`: the path goes on at an element drawn elsewhere. `rejoin`: where the other branches go on, when this one stops before that. */
export interface DrawnEnd extends Point { readonly id: string; readonly kind: 'end' | 'goto'; readonly target: string | null; readonly place: Place; readonly rejoin: string | null }
export interface Drawing {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly DrawnNode[];
  readonly lines: readonly DrawnLine[];
  readonly adds: readonly DrawnAdd[];
  readonly labels: readonly DrawnLabel[];
  readonly ends: readonly DrawnEnd[];
  /** Above the elements nothing leads to; null when there are none. */
  readonly loose: Point | null;
}

interface Pen {
  readonly nodes: DrawnNode[];
  readonly lines: DrawnLine[];
  readonly adds: DrawnAdd[];
  readonly labels: DrawnLabel[];
  readonly ends: DrawnEnd[];
  readonly fault: boolean;
}
type Draw = (pen: Pen, x: number, y: number) => void;
/** A drawn part around a vertical axis. */
interface Block { readonly left: number; readonly right: number; readonly height: number; readonly draw: Draw }

const refId = ({ owner, slot }: SlotRef): string => `${owner}.${slot}`;
const placeId = (place: Place): string => place.map(refId).join('+');
const line = (pen: Pen, id: string, ...points: readonly Point[]): void => void pen.lines.push({ id, points, fault: pen.fault });
const cardBlock = (name: string, width: number, height: number): Block => ({ left: width / 2, right: width / 2, height, draw: (pen, x, y) => void pen.nodes.push({ name, x, y }) });

export interface LayoutOptions {
  readonly startHeight: number;
  /** Elements with a fault path that is still empty: it is not in the automation until something is put on it. */
  readonly openFaults?: ReadonlySet<string>;
}

/** Auto-Layout: the position of everything `planFlow` puts under or beside each other. */
export function layoutFlow(body: JsonObject, { startHeight, openFaults }: LayoutOptions): Drawing {
  const plan = planFlow(body, openFaults);
  const start = cardBlock(START, START_WIDTH, startHeight);
  const top = stack(plan.start ? forkBlock(start, START, plan.start) : start, plan.path && pathBlock(plan.path, START));
  const others = plan.loose.map((path) => pathBlock(path, null));

  const pen: Pen = { nodes: [], lines: [], adds: [], labels: [], ends: [], fault: false };
  top.draw(pen, MARGIN + top.left, MARGIN);
  let width = MARGIN + top.left + top.right;
  let height = top.height;
  const corner = others.length ? { x: width + LANE_GAP * 2, y: MARGIN } : null;
  for (const [i, block] of others.entries()) {
    const x = width + LANE_GAP * (i === 0 ? 2 : 1) + block.left;
    block.draw(pen, x, MARGIN);
    width = x + block.right;
    height = Math.max(height, block.height);
  }
  const { nodes, lines, adds, labels, ends } = pen;
  return { nodes, lines, adds, labels, ends, width: width + MARGIN, height: height + MARGIN * 2, loose: corner };
}

const stack = (a: Block, b: Block | null): Block => (b === null ? a : {
  left: Math.max(a.left, b.left), right: Math.max(a.right, b.right), height: a.height + b.height, draw: (pen, x, y) => { a.draw(pen, x, y); b.draw(pen, x, y + a.height); },
});

/** Cards under each other, their fault paths at the side. `under`: the element the path comes from. */
function pathBlock(path: PlannedPath, under: string | null): Block {
  let height = 0;
  const rows = path.steps.map((step, i) => {
    const top = height + GAP;
    const card = cardBlock(step.name, CARD.width, CARD.height);
    const block = step.fork ? forkBlock(card, step.name, step.fork) : step.loop ? loopBlock(step.name, step.loop) : card;
    height = top + block.height;
    return { ...step, block, top, under: i === 0 ? under : path.steps[i - 1]!.name };
  });
  const { bottom, target, rejoin } = path;
  const tail = bottom === 'done' ? 0 : GAP + (bottom === 'open' ? 0 : END[bottom]);
  const left = Math.max(CARD.width / 2, ...rows.map((r) => r.block.left));
  let right = Math.max(CARD.width / 2, ...rows.map((r) => r.block.right));
  const sides = rows.flatMap(({ fault, name, top }) => {
    if (!fault) return [];
    const lane = pathBlock(fault.path, name);
    const x = right + LANE_GAP + lane.left;
    right = x + lane.right;
    return [{ id: refId(fault.ref), lane, x, y: top + CARD.height / 2 }];
  });
  const total = Math.max(height + tail, ...sides.map((s) => s.y + s.lane.height));
  return {
    left, right, height: total,
    draw: (pen, x, y) => {
      for (const r of rows) {
        segment(pen, { ...r, rejoin: null }, x, y + r.top - GAP, y + r.top);
        r.block.draw(pen, x, y + r.top);
      }
      if (bottom !== 'done') segment(pen, { place: path.place, quiet: path.quiet, under: rows.at(-1)?.name ?? under, rejoin: bottom === 'open' && target !== null ? null : rejoin }, x, y + height, y + (bottom === 'open' ? total : height + GAP));
      if (bottom === 'end' || bottom === 'goto') pen.ends.push({ id: placeId(path.place), kind: bottom, target, x, y: y + height + GAP, place: path.place, rejoin });
      for (const s of sides) {
        const own = { ...pen, fault: true };
        line(own, `${s.id} out`, { x: x + CARD.width / 2, y: y + s.y }, { x: x + s.x, y: y + s.y }, { x: x + s.x, y: y + s.y + SPREAD });
        pen.labels.push({ id: s.id, x: x + s.x, y: y + s.y + 14, text: 'Fault', fault: true });
        s.lane.draw(own, x + s.x, y + s.y);
      }
    },
  };
}

/** Branches side by side under their element; the open ones come together again at the bottom. */
function forkBlock(head: Block, owner: string, { ways, lanes: paths }: PlannedFork): Block {
  const lanes = paths.map((p) => ({ ...pathBlock(p, owner), open: p.bottom === 'open' }));
  let edge = 0;
  const axes = lanes.map((l) => { const x = edge + l.left; edge = x + l.right + LANE_GAP; return x; });
  const middle = (axes[0]! + axes.at(-1)!) / 2;
  const top = head.height + SPREAD;
  const deepest = Math.max(...lanes.map((l) => l.height));
  return {
    left: Math.max(head.left, middle), right: Math.max(head.right, edge - LANE_GAP - middle), height: top + deepest + (lanes.some((l) => l.open) ? SPREAD : 0),
    draw: (pen, x, y) => {
      head.draw(pen, x, y);
      lanes.forEach((lane, i) => {
        const at = x + axes[i]! - middle;
        const id = refId({ owner, slot: ways[i]!.id });
        const turn = y + head.height + SPREAD / 2;
        line(pen, `${id} out`, { x, y: y + head.height }, { x, y: turn }, { x: at, y: turn }, { x: at, y: y + top });
        pen.labels.push({ id, x: at, y: y + top + 10, text: ways[i]!.label ?? '', fault: false });
        lane.draw(pen, at, y + top);
        if (!lane.open) return;
        const bottom = y + top + deepest;
        line(pen, `${id} in`, { x: at, y: y + top + lane.height }, { x: at, y: bottom + SPREAD / 2 }, { x, y: bottom + SPREAD / 2 }, { x, y: bottom + SPREAD });
      });
    },
  };
}

/** A loop: its body at the right, going down and back up to it; what comes after the last item goes on straight below. */
function loopBlock(name: string, { each, after, inside: path }: PlannedLoop): Block {
  const inside = pathBlock(path, name);
  const at = CARD.width / 2 + LANE_GAP + inside.left;
  const back = at + inside.right + LANE_GAP / 2;
  const top = CARD.height / 2 + SPREAD;
  const height = top + inside.height + SPREAD;
  return {
    left: CARD.width / 2, right: back, height,
    draw: (pen, x, y) => {
      pen.nodes.push({ name, x, y });
      const id = refId({ owner: name, slot: each.id });
      const side = x + CARD.width / 2;
      line(pen, `${id} out`, { x: side, y: y + CARD.height / 2 }, { x: x + at, y: y + CARD.height / 2 }, { x: x + at, y: y + top });
      pen.labels.push({ id, x: x + at, y: y + top + 10, text: each.label ?? '', fault: false });
      inside.draw(pen, x + at, y + top);
      const bottom = y + top + inside.height;
      if (path.bottom === 'open') line(pen, `${id} back`, { x: x + at, y: bottom }, { x: x + at, y: bottom + SPREAD / 2 }, { x: x + back, y: bottom + SPREAD / 2 }, { x: x + back, y: y + 14 }, { x: side, y: y + 14 });
      line(pen, `${name} down`, { x, y: y + CARD.height }, { x, y: y + height });
      pen.labels.push({ id: refId({ owner: name, slot: after.id }), x, y: y + CARD.height + 22, text: after.label ?? '', fault: false });
    },
  };
}

interface Segment { readonly place: Place; readonly quiet: boolean; readonly under: string | null; readonly rejoin: string | null }
/** A straight piece down with its +, unless the same way has one above. Elements nothing leads to have neither. */
function segment(pen: Pen, { place, quiet, under, rejoin }: Segment, x: number, from: number, to: number): void {
  if (place.length === 0) return;
  const id = placeId(place);
  // One way can go on under several elements, when all the other branches of each of them end.
  line(pen, quiet ? `${id} under ${under}` : id, { x, y: from }, { x, y: to });
  if (!quiet) pen.adds.push({ id, x, y: from + GAP / 2 + 6, place, rejoin });
}
