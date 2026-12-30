import { useEffect, useState } from 'react';
import { MONTHS, WEEKDAYS, addMonths, monthGrid, toIsoDate, type YMD } from '../../ui/format';
import { ButtonIcon, cx } from '../../ui';
import { daysShown, fullDay, sameDay, type CalendarView } from './dates';
import { useRoving } from './use-roving';

export interface MiniMonthProps { readonly view: CalendarView; readonly date: YMD; readonly today: YMD; readonly onPick: (day: YMD) => void }

/** The small month of the sidebar. Its arrows leave the calendar where it is; a click on a day goes there. */
export function MiniMonth({ view, date, today, onPick }: MiniMonthProps) {
  const [month, setMonth] = useState<YMD>({ ...date, d: 1 });
  useEffect(() => setMonth({ y: date.y, m: date.m, d: 1 }), [date.y, date.m]);
  const weeks = monthGrid(month.y, month.m);
  const { box, cell, onKeyDown } = useRoving(weeks.length, 7, [1, 0]);
  const shown = daysShown(view, date);
  const isShown = (d: YMD): boolean => (view === 'month' ? d.y === date.y && d.m === date.m : shown.some((s) => sameDay(s, d)));
  return (
    <div className="dl-cal-mini" ref={box} onKeyDown={onKeyDown}>
      <div className="dl-cal-mini-head">
        <ButtonIcon icon="utility:left" label="Previous Month" onClick={() => setMonth(addMonths(month, -1))} />
        <h2 aria-live="polite">{MONTHS[month.m - 1]}</h2>
        <ButtonIcon icon="utility:right" label="Next Month" onClick={() => setMonth(addMonths(month, 1))} />
        <div className="slds-select_container">
          <select className="slds-select" aria-label="Pick a Year" value={month.y} onChange={(e) => setMonth({ ...month, y: Number(e.target.value) })}>
            {Array.from({ length: 201 }, (_, i) => today.y - 100 + i).map((y) => <option key={y}>{y}</option>)}
          </select>
        </div>
      </div>
      <table>
        <thead><tr>{WEEKDAYS.map((w) => <th key={w} scope="col"><abbr title={w}>{w.slice(0, 3)}</abbr></th>)}</tr></thead>
        <tbody>
          {weeks.map((week, row) => (
            <tr key={toIsoDate(week[0]!)}>
              {week.map((d, column) => (
                <td key={toIsoDate(d)} className={cx(isShown(d) && 'dl-cal-mini_shown', d.m !== month.m && 'dl-cal-mini_other', sameDay(d, today) && 'dl-cal-mini_today')}>
                  <button type="button" {...cell(row, column)} aria-label={fullDay(d)} aria-current={sameDay(d, today) ? 'date' : undefined} onClick={() => onPick(d)}>{d.d}</button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
