import { useLayoutEffect, type CSSProperties, type ReactNode } from 'react';
import { compareDates, formatClock, momentAt, type YMD } from '../../ui/format';
import { cx, useArea } from '../../ui';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { CalendarItem } from '../../../../packages/platform/src/calendar-api.js';
import { endedAt, hourLater, movedBy, piecesOn, shortTime, stretchedTo, timeAt, zoneText, type Bar, type Stay } from './dates';
import { ItemButton, keyOf, type ItemUse } from './ItemButton';
import { useBlockDrag } from './use-block-drag';
import { useRoving } from './use-roving';

const HOUR_HEIGHT = 80;
const SLOTS = 48;
const FIRST_HOUR = 8;
const px = (minutes: number): number => (minutes / 60) * HOUR_HEIGHT;

export interface GridColumn {
  readonly key: string;
  readonly day: YMD;
  /** Read out: "Tuesday, December 22, 2026", with the person's name in Availability. */
  readonly label: string;
  readonly head: ReactNode;
  readonly stays: readonly Stay[];
  /** Whose event a click makes; the signed-in person's when left out. */
  readonly owner?: string;
}
export interface TimeGridProps extends ItemUse {
  readonly columns: readonly GridColumn[];
  /** What stands in the row for all-day events. */
  readonly bars: readonly Bar[];
  readonly today: YMD;
  readonly onNew: (defaults: RecordValues) => void;
  readonly onMove: (item: CalendarItem, to: { readonly start: string; readonly end: string }) => void;
}

/** The 24 hours of one or more days, or of one day for several people. */
export function TimeGrid({ columns, bars, today, colorOf, onOpen, onNew, onMove }: TimeGridProps) {
  const { timeZone } = useArea();
  const { box, cell, onKeyDown } = useRoving(SLOTS + 1, columns.length, [FIRST_HOUR * 2 + 1, Math.max(columns.findIndex((c) => compareDates(c.day, today) === 0), 0)]);
  useLayoutEffect(() => { box.current!.scrollTop = FIRST_HOUR * HOUR_HEIGHT - 8; }, [box]);
  // In Availability a step to the side would give the event to somebody else.
  const { drag, start } = useBlockDrag(box, columns.length, HOUR_HEIGHT, ({ stay: { item, to } }, { kind, days, minutes }) =>
    onMove(item, kind === 'move' ? movedBy(item, days, minutes, timeZone) : { start: item.start, end: endedAt(item, to + minutes, timeZone) }));
  const lanes = bars.reduce((most, b) => Math.max(most, b.lane + 1), 0);
  const slot = ({ day }: GridColumn, index: number): void => {
    const at = momentAt({ date: day, time: timeAt(index * 30) }, timeZone);
    onNew({ StartDateTime: at, EndDateTime: hourLater(at) });
  };
  const wholeDay = ({ day }: GridColumn): void => {
    const at = momentAt({ date: day, time: { h: 0, min: 0 } }, timeZone);
    onNew({ StartDateTime: at, EndDateTime: at, IsAllDayEvent: true });
  };
  const shade = (c: GridColumn): string | false => compareDates(c.day, today) < 0 && 'dl-cal_past';
  return (
    <div className="dl-cal-grid" ref={box} onKeyDown={onKeyDown} style={{ '--dl-cal-columns': columns.length } as CSSProperties}>
      <div className="dl-cal-top">
        <div className="dl-cal-row">
          <span className="dl-cal-zone">{zoneText(timeZone, columns[0]?.day ?? today)}</span>
          {columns.map((c) => <div key={c.key} className={cx('dl-cal-head', compareDates(c.day, today) === 0 && 'dl-cal-head_today')}>{c.head}</div>)}
        </div>
        <div className="dl-cal-row dl-cal-whole" style={{ height: lanes ? lanes * 22 + 4 : 12 }}>
          <span className="dl-cal-gutter" />
          {columns.map((c, i) => <button key={c.key} type="button" {...cell(0, i)} className={cx('dl-cal-whole-day', shade(c))} aria-label={`New all-day event, ${c.label}`} onClick={() => wholeDay(c)} />)}
          <div className="dl-cal-bars">
            {bars.map((b) => <ItemButton key={keyOf(b.stay, b.lane) + b.from} stay={b.stay} kind="bar" colorOf={colorOf} onOpen={onOpen} style={{ gridColumn: `${b.from + 1} / ${b.to + 2}`, gridRow: b.lane + 1 }} />)}
          </div>
        </div>
      </div>
      <div className="dl-cal-row dl-cal-hours">
        <div className="dl-cal-gutter" aria-hidden="true">{Array.from({ length: 23 }, (_, h) => <span key={h} style={{ top: (h + 1) * HOUR_HEIGHT }}>{shortTime((h + 1) * 60)}</span>)}</div>
        {columns.map((c, i) => (
          <div key={c.key} className={cx('dl-cal-column', shade(c), drag?.key.startsWith(`${c.key}|`) && 'dl-cal-column_drag')} role="group" aria-label={c.label}>
            {Array.from({ length: SLOTS }, (_, s) => <button key={s} type="button" {...cell(s + 1, i)} className="dl-cal-slot" aria-label={`New event, ${c.label}, ${formatClock(timeAt(s * 30))}`} onClick={() => slot(c, s)} />)}
            {piecesOn(c.day, c.stays).map((piece) => {
              const { stay, top, bottom, column, columns: beside, isLast } = piece;
              const key = `${c.key}|${keyOf(stay, column)}`;
              const mine = drag?.key === key ? drag : null;
              const mayDrag = stay.item.record?.object === 'Event' && stay.item.record.mayEdit;
              return (
                <div key={key} className={cx('dl-cal-block', mayDrag && 'dl-cal-block_drag', mine && 'dl-cal-block_held')} onPointerDown={mayDrag ? (e) => start(e, key, 'move', piece, i) : undefined}
                  style={{
                    top: px(top), height: px((mine?.kind === 'stretch' ? stretchedTo(piece, mine.minutes) : bottom) - top) - 1, left: `${(column / beside) * 100}%`, width: `calc(${100 / beside}% - 2px)`,
                    ...(mine?.kind === 'move' && { transform: `translate(${mine.days * mine.width}px, ${px(mine.minutes)}px)` }),
                  }}>
                  <ItemButton stay={stay} kind="block" colorOf={colorOf} onOpen={onOpen} />
                  {mayDrag && isLast && <span className="dl-cal-stretch" aria-hidden="true" onPointerDown={(e) => start(e, key, 'stretch', piece, i)} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
