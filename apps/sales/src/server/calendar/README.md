# Calendar

The server part of the Calendar tab. Shapes and routes: `packages/platform/src/calendar-api.ts`.

| File | What |
|---|---|
| `calendars.ts` | The calendars: which are switched on, and those made from an object |
| `items.ts` | Events and the records of an object as items of a calendar |
| `shown.ts` | What the calendars that are switched on hold in a range of days |

Only the days that are asked for are read, at most 45, with at most 1,000 events and 500 records of each object.
