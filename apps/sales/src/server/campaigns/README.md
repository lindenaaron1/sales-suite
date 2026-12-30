# Campaign members and actionable lists

| File | What |
|---|---|
| `members.ts` | Adds leads or contacts to a campaign, gives them a status, takes them out; answers how many were added, were there already or were refused |
| `member-hook.ts` | What every save of a campaign member keeps true, whichever way it comes in: one lead or contact, once in a campaign, and the date of the first response |
| `on-convert.ts` | A converted lead's memberships become the contact's, and its newest campaign the source of the new opportunity |
| `actionable-lists.ts` | Adds records to an actionable list |

The addresses are in `../routes/campaigns.ts`.
