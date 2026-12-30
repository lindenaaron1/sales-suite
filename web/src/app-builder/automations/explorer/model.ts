import { byOrder, LAST_ORDER, numbersFor, type ProgramStep, type TriggeredFlow, type TriggerEvent, type TriggerMoment, type TriggersView } from '../flow';

export type Status = 'all' | 'active' | 'inactive';
export interface Shown { readonly event: TriggerEvent; readonly status: Status }

export const MOMENT_TITLES: Readonly<Record<TriggerMoment, { readonly title: string; readonly when: string }>> = {
  before: { title: 'Fast Field Updates', when: 'Before the record is saved' },
  after: { title: 'Actions and Related Records', when: 'After the record is saved' },
  delete: { title: 'Before the Record Is Deleted', when: 'Before the record is deleted' },
};

export const momentsOf = (event: TriggerEvent): readonly TriggerMoment[] => (event === 'Delete' ? ['delete'] : ['before', 'after']);
export const isShown = (flow: TriggeredFlow, { event, status }: Shown): boolean => flow.events.includes(event) && (status === 'all' || flow.active === (status === 'active'));
export const stepsOf = (view: TriggersView, event: TriggerEvent, moment: TriggerMoment): readonly ProgramStep[] => view.steps.filter((s) => s.moment === moment && s.events.includes(event));

export interface PathRow { readonly flow: TriggeredFlow; readonly path: TriggeredFlow['paths'][number] }
export const pathsOf = (view: TriggersView, shown: Shown, async: boolean): readonly PathRow[] =>
  view.flows.filter((f) => isShown(f, shown)).flatMap((flow) => flow.paths.filter((p) => (p.pathType === 'AsyncAfterCommit') === async).map((path) => ({ flow, path })));

/** "3 Days After Close Date"; `fieldLabel` knows the object's fields. */
export function pathTime({ offsetNumber, offsetUnit, timeSource, recordField }: PathRow['path'], fieldLabel: (name: string) => string): string {
  const amount = offsetNumber ?? 0;
  const from = timeSource === 'RecordField' && recordField ? fieldLabel(recordField) : 'the record is saved';
  if (amount === 0) return `At ${from}`;
  const unit = offsetUnit ?? 'Days';
  return `${Math.abs(amount)} ${Math.abs(amount) === 1 ? unit.replace(/s$/, '') : unit} ${amount < 0 ? 'Before' : 'After'} ${from}`;
}

/** What is known of every automation of one moment while its order is changed; the ones not on the screen are in it too. */
export type Numbered = readonly TriggeredFlow[];
const sorted = (flows: Numbered): Numbered => [...flows].sort(byOrder);
export const numbered = (view: TriggersView, moment: TriggerMoment): Numbered => sorted(view.flows.filter((f) => f.moment === moment));

/**
 * Puts those on the screen in another order; the others keep their places between them, and their numbers too unless the
 * order needs another one. Null when no numbers give that order.
 */
export function reordered(all: Numbered, onScreen: Numbered): Numbered | null {
  const names = new Set(onScreen.map((f) => f.name));
  let next = 0;
  const wanted = all.map((f) => (names.has(f.name) ? onScreen[next++]! : f));
  const numbers = numbersFor(wanted.map((f) => ({ ...f, fixed: f.locked !== null || !names.has(f.name) }))) ?? numbersFor(wanted.map((f) => ({ ...f, fixed: f.locked !== null })));
  return numbers && sorted(all.map((f) => ({ ...f, order: numbers.get(f.name) ?? null })));
}

/** The numbers a person gave, by automation. */
export type Orders = ReadonlyMap<string, number | null>;
export const withOrders = (all: Numbered, orders: Orders): Numbered => sorted(all.map((f) => (orders.has(f.name) && f.locked === null ? { ...f, order: orders.get(f.name)! } : f)));
export const ordersOf = (before: Numbered, now: Numbered): Orders => new Map(changesOf(before, now).map((c) => [c.name, c.order]));

/** What was typed: a number, null for an empty box, undefined for anything else. */
export function readOrder(typed: string): number | null | undefined {
  const text = typed.trim();
  if (text === '') return null;
  const n = Number(text);
  return /^\d+$/.test(text) && n >= 1 && n <= LAST_ORDER ? n : undefined;
}

export interface OrderChange { readonly name: string; readonly version: number; readonly order: number | null }
export const changesOf = (before: Numbered, now: Numbered): readonly OrderChange[] => {
  const was = new Map(before.map((f) => [f.name, f.order]));
  return now.filter((f) => was.get(f.name) !== f.order).map((f) => ({ name: f.name, version: f.newestVersion, order: f.order }));
};
