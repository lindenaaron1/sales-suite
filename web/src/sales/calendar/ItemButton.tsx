import type { CSSProperties } from 'react';
import { cx, useArea } from '../../ui';
import { shortTime, whenText, type Stay } from './dates';

/** What the views need to know about the calendars and what can be done with an item. */
export interface ItemUse {
  readonly colorOf: (calendar: string) => string;
  readonly onOpen: (stay: Stay, button: HTMLElement) => void;
}
export const titleOfItem = ({ item }: Stay): string => (item.record ? item.record.title || '(no subject)' : 'Busy');
/** Two busy times can be the same in everything but the lane they are drawn in. */
export const keyOf = ({ item }: Stay, lane: number): string => `${item.calendar}/${item.record?.id ?? `busy ${lane}`}/${item.start}/${item.end}`;

export interface ItemButtonProps extends ItemUse {
  readonly stay: Stay;
  /** A block on the grid of hours has room for its time in a line of its own. */
  readonly kind: 'block' | 'bar';
  readonly style?: CSSProperties;
  readonly className?: string;
}

/** An item in the colour of its calendar; a click opens its card. */
export function ItemButton({ stay, kind, style, className, colorOf, onOpen }: ItemButtonProps) {
  const { timeZone } = useArea();
  const { item, from, to } = stay;
  const title = titleOfItem(stay);
  const time = item.allDay ? null : kind === 'block' ? `${shortTime(from)} - ${shortTime(to)}` : shortTime(from);
  return (
    <button type="button" className={cx('dl-cal-item', `dl-cal-item_${kind}`, className)} style={{ backgroundColor: colorOf(item.calendar), ...style }}
      aria-label={`${title}, ${whenText(stay, timeZone)}`} title={title} onClick={(e) => onOpen(stay, e.currentTarget)}>
      {kind === 'bar' && time && <span className="dl-cal-item-time">{time}</span>}
      <span className="dl-cal-item-title">{title}</span>
      {kind === 'block' && time && <span className="dl-cal-item-time">{time}</span>}
    </button>
  );
}
