# Convert Lead

An account, a contact and an opportunity, each made from the lead or chosen from what is there, and a follow-up task.

| File | What |
|---|---|
| `ConvertWindow.tsx` | The window: loads the lead and what looks like it, sends the request, then shows the finished screen |
| `form.ts` | What was filled in, what is missing, and the request made from it |
| `PartChoice.tsx` | "Create New" or "Choose Existing" for one of the three |
| `TaskPart.tsx` | Task Information and Additional Information |
| `ConvertedScreen.tsx` | "Your lead has been converted" |
| `ConvertPage.tsx` | `/sales/o/Lead/convert?id=...`: the same window by its address |
