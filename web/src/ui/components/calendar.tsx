import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useArea } from '../core/area';
import { cx } from '../core/cx';
import { MONTHS, WEEKDAYS, addDays, addMonths, compareDates, formatDate, monthGrid, parseIsoDate, toIsoDate, todayIn, weekday, type YMD } from '../format';
import { Button, ButtonIcon } from './buttons';

export interface CalendarProps {
  readonly value: string | null;
  readonly onPick: (iso: string) => void;
  readonly min?: string;
  readonly max?: string;
  /** Puts the focus on the day when it opens. */
  readonly takeFocus?: boolean;
}

/** The day a key moves to: arrows by day and week, Page Up/Down by month (Alt: by year), Home/End within the week. */
export function moveDay(day: YMD, key: string, alt: boolean): YMD | null {
  switch (key) {
    case 'ArrowLeft': return addDays(day, -1);
    case 'ArrowRight': return addDays(day, 1);
    case 'ArrowUp': return addDays(day, -7);
    case 'ArrowDown': return addDays(day, 7);
    case 'PageUp': return addMonths(day, alt ? -12 : -1);
    case 'PageDown': return addMonths(day, alt ? 12 : 1);
    case 'Home': return addDays(day, -weekday(day));
    case 'End': return addDays(day, 6 - weekday(day));
    default: return null;
  }
}

/** The month calendar under a date box. */
export function Calendar({ value, onPick, min, max, takeFocus }: CalendarProps) {
  const { timeZone } = useArea();
  const today = todayIn(timeZone);
  const chosen = parseIsoDate(value);
  const [day, setDay] = useState<YMD>(chosen ?? today);
  const table = useRef<HTMLTableElement | null>(null);
  const [focusDay, setFocusDay] = useState(Boolean(takeFocus));
  useEffect(() => {
    if (!focusDay) return;
    table.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    setFocusDay(false);
  }, [focusDay, day]);
  const low = parseIsoDate(min);
  const high = parseIsoDate(max);
  const blocked = (d: YMD): boolean => (low !== null && compareDates(d, low) < 0) || (high !== null && compareDates(d, high) > 0);
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!blocked(day)) onPick(toIsoDate(day)); return; }
    const next = moveDay(day, e.key, e.altKey);
    if (!next) return;
    e.preventDefault();
    setDay(next);
    setFocusDay(true);
  };
  return (
    <div className="slds-datepicker" role="group" aria-label={`Date picker: ${MONTHS[day.m - 1]}`}>
      <div className="slds-datepicker__filter slds-grid">
        <div className="slds-datepicker__filter_month slds-grid slds-grid_align-spread slds-grow">
          <div className="slds-align-middle"><ButtonIcon icon="utility:left" variant="container" label="Previous Month" onClick={() => setDay(addMonths(day, -1))} /></div>
          <h2 className="slds-align-middle" aria-live="polite">{MONTHS[day.m - 1]}</h2>
          <div className="slds-align-middle"><ButtonIcon icon="utility:right" variant="container" label="Next Month" onClick={() => setDay(addMonths(day, 1))} /></div>
        </div>
        <div className="slds-shrink-none slds-form-element">
          <div className="slds-select_container">
            <select className="slds-select" aria-label="Pick a Year" value={day.y} onChange={(e) => setDay(addMonths(day, (Number(e.target.value) - day.y) * 12))}>
              {Array.from({ length: 201 }, (_, i) => today.y - 100 + i).map((y) => <option key={y}>{y}</option>)}
            </select>
          </div>
        </div>
      </div>
      <table ref={table} className="slds-datepicker__month" role="grid" onKeyDown={onKeyDown}>
        <thead><tr>{WEEKDAYS.map((w) => <th key={w} scope="col"><abbr title={w}>{w.slice(0, 3)}</abbr></th>)}</tr></thead>
        <tbody>
          {monthGrid(day.y, day.m).map((week) => (
            <tr key={toIsoDate(week[0]!)}>
              {week.map((d) => {
                const iso = toIsoDate(d);
                const on = chosen !== null && compareDates(d, chosen) === 0;
                const other = d.m !== day.m;
                const no = blocked(d);
                return (
                  <td key={iso} role="gridcell" aria-selected={on} aria-disabled={no || undefined} aria-current={compareDates(d, today) === 0 ? 'date' : undefined} aria-label={formatDate(iso)}
                    tabIndex={compareDates(d, day) === 0 ? 0 : -1} className={cx(compareDates(d, today) === 0 && 'slds-is-today', on && 'slds-is-selected', other && 'slds-day_adjacent-month', no && 'slds-disabled-text')}
                    onClick={() => { if (!no) onPick(iso); }}>
                    <span className="slds-day">{d.d}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <Button variant="base" className="slds-align_absolute-center slds-text-link sf-today" disabled={blocked(today)} onClick={() => onPick(toIsoDate(today))}>Today</Button>
    </div>
  );
}
