import { MONTHS, WEEKDAYS, compareDates, toIsoDate, type YMD } from '../../ui/format';
import { cx, useArea } from '../../ui';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { barsOn, fitted, fullDay, hourLater, nextHourOn, sameDay, type Stay } from './dates';
import { ItemButton, keyOf, type ItemUse } from './ItemButton';
import { useRoving } from './use-roving';

/** So many lines fit under the number of the day. */
const ROOM = 3;

export interface MonthGridProps extends ItemUse {
  readonly days: readonly YMD[];
  readonly month: YMD;
  readonly today: YMD;
  readonly stays: readonly Stay[];
  readonly onNew: (defaults: RecordValues) => void;
  readonly onDay: (day: YMD) => void;
}

export function MonthGrid({ days, month, today, stays, colorOf, onOpen, onNew, onDay }: MonthGridProps) {
  const { timeZone } = useArea();
  const weeks = Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
  const here = Math.max(days.findIndex((d) => sameDay(d, today)), 0);
  const { box, cell, onKeyDown } = useRoving(weeks.length, 7, [Math.floor(here / 7), here % 7]);
  const make = (day: YMD): void => {
    const at = nextHourOn(day, Date.now(), timeZone);
    onNew({ StartDateTime: at, EndDateTime: hourLater(at) });
  };
  const first = { ...month, d: 1 };
  return (
    <div className="dl-cal-month" ref={box} onKeyDown={onKeyDown}>
      <div className="dl-cal-week dl-cal-week_heads">{WEEKDAYS.map((w) => <abbr key={w} className="dl-cal-head" title={w}>{w.slice(0, 3)}</abbr>)}</div>
      {weeks.map((week, row) => {
        const { shown, more } = fitted(barsOn(week, stays), 7, ROOM);
        return (
          <div key={toIsoDate(week[0]!)} className="dl-cal-week">
            {week.map((d, i) => (
              <button key={toIsoDate(d)} type="button" {...cell(row, i)} className={cx('dl-cal-cell', compareDates(d, first) < 0 && 'dl-cal_past')} aria-label={`New event, ${fullDay(d)}`} aria-current={sameDay(d, today) ? 'date' : undefined} onClick={() => make(d)}>
                <span className={cx('dl-cal-number', sameDay(d, today) && 'dl-cal-number_today')}>{d.d === 1 || (row === 0 && i === 0) ? `${MONTHS[d.m - 1]!.slice(0, 3)} ${d.d}` : d.d}</span>
              </button>
            ))}
            <div className="dl-cal-bars dl-cal-bars_month">
              {shown.map((b) => <ItemButton key={keyOf(b.stay, b.lane)} stay={b.stay} kind="bar" colorOf={colorOf} onOpen={onOpen} style={{ gridColumn: `${b.from + 1} / ${b.to + 2}`, gridRow: b.lane + 1 }} />)}
              {more.map((n, i) => n > 0 && <button key={i} type="button" className="slds-button dl-cal-more" style={{ gridColumn: i + 1, gridRow: ROOM }} aria-label={`${n} more on ${fullDay(week[i]!)}`} onClick={() => onDay(week[i]!)}>+{n} more</button>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
