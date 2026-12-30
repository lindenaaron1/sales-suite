import type { YMD } from '../../ui/format';
import { Button, ButtonGroup, ButtonIcon, ListHeader, MenuButton, iconOr, type MenuEntry } from '../../ui';
import { useButtonText } from '../api/context';
import { daysShown, sameDay, stepped, titleOf, VIEW_NAMES, VIEWS, type CalendarView } from './dates';

export interface CalendarHeaderProps {
  readonly view: CalendarView;
  readonly date: YMD;
  readonly today: YMD;
  readonly sidebar: boolean;
  readonly onGo: (view: CalendarView, date: YMD) => void;
  readonly onTable: () => void;
  readonly onRefresh: () => void;
  readonly onNew: () => void;
  readonly onSidebar: () => void;
}

export function CalendarHeader({ view, date, today, sidebar, onGo, onTable, onRefresh, onNew, onSidebar }: CalendarHeaderProps) {
  const words = useButtonText();
  const unit = VIEW_NAMES[view];
  const isNow = view === 'month' ? date.y === today.y && date.m === today.m : daysShown(view, date).some((d) => sameDay(d, today));
  const views: readonly MenuEntry[] = [
    ...VIEWS.map((v) => ({ id: v, label: VIEW_NAMES[v], checked: v === view, onSelect: () => onGo(v, date) })),
    { id: 'table', label: 'Table', checked: false, onSelect: onTable },
  ];
  return (
    <div className="dl-cal-header">
      <ListHeader icon={iconOr('standard:event')} objectLabel="Calendar" title={titleOf(view, date)} actions={(
        <>
          <ButtonGroup label="Dates">
            <ButtonIcon icon="utility:chevronleft" variant="border-filled" label={`Previous ${unit}`} onClick={() => onGo(view, stepped(view, date, -1))} />
            <ButtonIcon icon="utility:chevronright" variant="border-filled" label={`Next ${unit}`} onClick={() => onGo(view, stepped(view, date, 1))} />
          </ButtonGroup>
          <Button disabled={isNow} onClick={() => onGo(view, today)}>Today</Button>
          <ButtonIcon icon="utility:refresh" variant="border-filled" label="Refresh" onClick={onRefresh} />
          <MenuButton icon="utility:event" more label="Calendar View" items={views} />
          <Button onClick={onNew}>{words('NewEvent')}</Button>
          <ButtonIcon icon="utility:toggle_panel_right" variant="border-filled" className={sidebar ? 'slds-is-selected' : undefined} label={sidebar ? 'Hide Sidebar' : 'Show Sidebar'} aria-expanded={sidebar} onClick={onSidebar} />
        </>
      )} />
    </div>
  );
}
