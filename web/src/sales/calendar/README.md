# Calendar

The Calendar tab, `/sales/o/Event/home?startDate=2026-12-22&view=week`. The list of events is at `/sales/o/Event/list`. The
server part is in `apps/sales/src/server/calendar/`.

| File | What |
|---|---|
| `CalendarPage.tsx` | The page: what it loads, which window is open, saving a dragged event |
| `CalendarHeader.tsx`, `CalendarSidebar.tsx`, `CalendarRow.tsx`, `MiniMonth.tsx` | What stands around the grid |
| `TimeGrid.tsx`, `use-block-drag.ts` | Week and Day: columns of 24 hours; moving and stretching an event |
| `MonthGrid.tsx` | The month |
| `ItemButton.tsx`, `EventCard.tsx` | An item in its calendar's color, and the card a click opens |
| `CreateCalendarWindow.tsx` | Create Calendar |
| `dates.ts` | All arithmetic with days and the clock, without a screen: weeks, titles, overlaps, dragging |
| `use-roving.ts` | The grid as one stop for the Tab key, with the arrow keys inside |
| `calls.ts` | The routes (`packages/platform/src/calendar-api.ts`) |

Events are made in the usual New Event window (`record/RecordWindow.tsx`) and changed through `crm.update`.
