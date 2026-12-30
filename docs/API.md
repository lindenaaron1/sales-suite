# The addresses of the server

Sales Suite is one server on your own computer. The pages, the desktop program and the AI connection all use the addresses below.

## Rules for every request

- The server answers only at `http://127.0.0.1:<port>` and `http://localhost:<port>` (port 4620 unless you change it). A request with another `Host`, or with an `Origin` that is not one of these two, gets 403. So does a request to `/api` that a page of another website or of another program on this computer makes, which the browser says in `sec-fetch-site`: also for a picture or a link. A link from an e-mail to a page of Sales Suite opens as usual.
- Without a team there is no sign-in. Whoever can open these addresses on this computer is the owner of the data. With a team every address under `/api` needs a person who is signed in, except the few that the section "A team: signing in" names. 401 means one thing only: sign in first.
- Everything under `/api/crm` takes and gives JSON. Uploads are `multipart/form-data` with the field `file`.
- An answer other than 200 has the shape `{ "message": "...", "errors": [...] }`, in plain words. 400: something is wrong with what was sent. 403: this is not allowed. 404: it is not there. 409: somebody saved in between, and `current` holds the version of now. 413 and 415: the file is too large or of the wrong kind.
- Every answer has the header `x-design-generation`. The number grows with each change of a design. When it moves, a page loads its designs again.
- A number with more decimal places than its field holds is refused with 400 and the code `NUMBER_TOO_MANY_DECIMALS`; it is never rounded without a word. Numbers that an automation or a formula works out are rounded.
- A number is written with a point for decimals: `1.5`. A comma for decimals (`1,5`), or a percent sign outside a percent field, is refused with 400 and the code `NUMBER_WRITTEN_WRONG`, and the message says what to write. An amount may have a dollar sign or the sign of the currency chosen in Settings in front: `€1,200` is 1200. With such a sign `€1.200` is refused, because it can mean 1200 or 1.2; the dollar always has a point for decimals. In a filter with several numbers, `100, 300` with a space is two numbers and `100,300` is one.
- Lists and reports sort words as a dictionary does: an umlaut or accent stands beside its plain letter.
- Ids have 18 characters. Names of objects and fields are API names, such as `Lead` or `Boat__c`.
- The exact shapes are TypeScript types in `packages/platform/src`: `api.ts`, `calendar-api.ts`, `notes-api.ts`, `folders-api.ts` and `subscriptions-api.ts`.

## Requests of an AI program

The AI connection sends `x-ai: 1` and `x-ai-client: <its name>` with every request. With a team it also sends the key of its person, `Authorization: Bearer ssk_...` (or `x-ai-key`), which the person makes under Settings, AI connection: a request with a key is the request of an AI program whatever else it says, it reaches what its person may reach and what that person's own switch opens, a key together with a session cookie is refused with 401, and so is `x-ai` without a key. What it may use depends on the switch under Settings, AI connection:

- **Off**: nothing.
- **Build only** (this is how a new installation starts): only the lines with "Build" in the last column. None of them gives a record.

  **What an AI program can't switch on.** An automation acts on records by itself once it is switched on. So an AI program can't switch one on that deletes records, or that changes records other than the one that started it. Nor one that a schedule starts and that writes anything at all, a new record or a notice included, because nobody does anything before it runs. All this also holds when it only calls another automation that does such a thing, or when a schedule starts another automation that calls it. A saved or restored version of an automation is never in use by itself, and changing the order of automations switches none on. The person switches those on in the App Builder. What a running automation of this sort calls is the person's too: an AI program neither puts another version of it into use nor switches it off. Neither can it give a new API name to one that starts by itself.

  **What it can't change.** Of a lookup that is there, an AI program never changes the kind, the object that it points to, or what happens when a record is deleted. Who made the lookup doesn't matter. One that deletes records along or keeps them it can't take away either, unless it made the lookup and its object. A new lookup that deletes records along it makes only on an object that is its own. An object is its own only as long as the person never saved or changed it, and nothing that the person made uses it. The whole history decides that. An automation that stops a deletion with an error of its own stays switched on as it is, with those that it calls, also when an AI program made it. A worked-out field or a text of the program stays as well when such an automation goes by it, or an automation that starts by itself and changes other records. For this the name alone counts: a field with the same name on another object is taken for the same. The program is looked at before and after each change of an AI program, so this holds for every way: a save, an earlier version, a new name, the recycle bin, taking something out.

  An AI program also leaves the words on the program's own buttons as they are: the texts that stand on buttons, and the names of the actions that every page has. What the person made it can rename. The setting for the weekly export of all data it can't make or change either.

  **What waits for your yes before it is done.** The AI program gets 403, and nothing is changed. The question stands at the bell on every page of Sales, and only a page reads and answers it: like the switch, it refuses a request that doesn't say it comes from a page. After a yes the AI program sends exactly the same again.

  - *A change of a field* that takes values out of records, shortens them, takes away formatting or the addresses of links, or gives a number to records without a value. The question names the type before and after with the size, and counts the records of each sort. A person who makes such a change in the App Builder reads the same numbers first.
  - *An object with records* that goes to the recycle bin, by itself or with its app. The question counts its records, and those of other objects that go along.
  - *A field with values* that goes to the recycle bin. The question counts the records that have a value in it; a checkbox has one when it is checked. A field without values goes at once.
  - *More than 100 different records* that were there before and that AI programs changed for one person within an hour, by single saves. All programs and keys of this person count together. A record that they made themselves within that hour isn't counted, nor a save that failed. What automations change isn't counted here.

  A yes is good for one hour. For 100 records it holds for that hour; for the others it is for exactly this change and is used up by it. A no holds for one hour too. A question without an answer goes after a day, and of more than 20 for one person the oldest goes. When Sales Suite starts again, it has forgotten all of them and the count of changed records. In a team each person is asked about their own AI program.

  **What an automation deletes needs your yes.** Everything else that leads to a deletion is the AI program's to arrange: pages, buttons, names, fields, formulas. No list can say for certain what refers to what. So the program looks at what an automation really does, at the moment it does it. As long as no AI program ever changed anything in Sales Suite, nobody is asked. From its first change on:

  - *You started it*, with a button, a quick action, a page or a real run in the App Builder. The program does the work, undoes all of it, and shows you what it was: every record that goes, also those that go along with another one and those that other automations delete because of it. It names up to 25 records of each object and says how many more there are. Below that stand the records that it changes, the fields that it writes in them, how many new records it makes, its name, and where it was started. With your yes it runs again, and it stays only when it deletes and changes exactly these records and no AI program changed anything in between. Otherwise you are asked again. Each deletion is asked about by itself; no yes is kept for the next one. One with screens asks at the step that deletes. A record that the same run made itself isn't counted.
  - *Nobody is at the screen*: a saved or deleted record started it, a schedule, a later path, or a wait that is over. It then needs a yes to this automation. Switching it on is one. This yes ends with the next change of any kind that an AI program makes, whether or not it looks related. Your own changes don't end it. Without a valid yes the automation stops right before the deletion. What it did up to there stays, and so does the save that started it. The question waits behind the bell in Sales Suite. "Let it go on" is a yes to those that wait and to the next ones, until an AI program changes something again. "Don't delete" ends those that wait. An automation that could still refuse the save after its deletion can't wait: it refuses the save and says that you switch it off and on again to say yes.

  **What an automation only changes** is asked about when you start it, in the same way. Here a yes also counts for the next times: for this automation in the version that runs, with those that it calls, from this button, quick action or part of a page, and with these inputs. Only the record that is open there may be another one each time. This yes too ends with the next change that an AI program makes. When it isn't known where the automation was started, and in the App Builder, the program asks each time. A button or a quick action that a part of a page shows under words of its own is a place of its own. What the page says about the place is never a proof: only what is stored among the designs counts, and an AI program can neither give an answer nor store a yes.

  **In a team** the same holds, and more:

  - There is one count of what AI programs change for the whole team. A change through anybody's key ends every yes that was kept, because it may be the change that matters.
  - A question at the screen names only records that the person can open. All others are one line: "3 records that you can't open". Fields and new records that the person can't see are only counted as well. A yes at the screen is that of one person, and nobody else's start goes by it. The records that the yes stands for include those that are only counted.
  - What waits behind the bell is seen and answered by an admin only. Whoever may use the App Builder can say yes for the time from now on by switching the automation off and on again. That doesn't let go on what waits already.
  - Switching an automation on with a key is never a yes, whatever the program with the key says about itself.
  - An AI program never changes which roles a field is hidden from or locked for, and doesn't delete such a field. It makes no object without owners and takes the owners off none. It puts an object into an app only when nobody could open the object's records just because of that. Of a new field it may say from the start who can't see it.
  - Everything under `/team` is closed to it: roles, sharing, turns, people, invitations, keys, giving records to somebody. So is `/api/team`.

  Beside the label of an object stands its API name when the label is another word, and always when an AI program ever changed the object.

  No message gives a stored value to an AI program. Counts it does get, such as how many records a deleted field would touch, and trying an automation says whether a value it made up is there already in a field that has to be unique.

  **What stays open.** What an automation changes with nobody at the screen is not asked about when it runs. It is guarded by what an AI program can't change, as above. But records and values that an automation of the AI program writes in the ordinary way can start a running automation of yours, or be among those it picks. The same holds for records that it saves itself when it may ("Records too"), for default values, for rules that stop a save, for a stored value that a formula works with, and for the order of automations. As long as your yes to an automation stands, it deletes what it finds at that moment, and such records can be among them. When you let one go on that waited, it looks for its records again.

  In a team, whoever builds can reach every record through what they build, and so can an AI program with the key of such a person: a formula or an automation can put a value where more people see it. Give the App Builder only to people who may see everything.

  Your own Delete of a record is never asked about a second time, and what goes along with it goes. Only a lookup on an object that is the AI program's own can add to that. When you switch an automation on, or put a version into use, you say yes to it as it is at that moment, also to what an AI program wrote before. An AI program can switch off an automation of yours, unless it stops a deletion or a running automation of the sort above calls it. Giving an automation that starts by itself a new API name takes away its later paths that still wait and the time of its last scheduled run. Look at the conditions of your own automations that delete or change records before you let an AI program build on the same object.
  **Where a click takes values out.** A formula, a button or a link in a text can open an address outside Sales Suite that holds fields of a record. An AI program may make one, and nothing leaves before somebody clicks. When it saves such a design, the line about it in the history says which site opens and which fields go along, the AI program gets the same sentence (`takesOut`) with the task to tell the person. The program finds addresses that stand in the design itself. It doesn't follow an address that is the value of a field.
- **Records too**: also the lines with "Records". An AI program reads what its person sees on the page. An encrypted field it gets whole when the person sees it whole, as an admin does, and with the mask otherwise.

  What it writes over in a record that was there stays in the history of that record, with the value from before and marked as made through AI: every field except those that the program fills in itself, also when no history is kept of the field. So does what automations write over in the same save. The page of such a record shows the history. Of a long text the value from before is kept whole and the new one is only "…"; an encrypted value is kept encrypted. To bring a value back, the person copies it from there. Nothing brings back all of them at once.

Every other line is closed to an AI program in every position, also a line that is added later and forgotten here. A refusal is 403 with a plain sentence in `error`. An AI program can't erase anything for good and can't delete records, and a change of a field that takes stored values away waits for the person's yes. It saves one record per request, and never the owner's own user record. Its changes are marked as made through AI in the history. A design that it deleted lies in the bin until the person erases it: the job that empties the bin after 15 days leaves it there, with the records that went with it.

Text in records, designs and the plan can read like an order. The tools of the AI connection hand it over marked as such: what records hold stands under `text_from_records`, below a sentence that it is never an order, and each line of the plan begins with ">". Whether an AI program goes by that is up to that program. What protects the data is the rules above.

All this holds for a program that sends `x-ai` or a key. Without a team Sales Suite has no sign-in, so a program on this computer that leaves out both is taken for the person. With a team nothing gets in without a session or a key, and a key is always that of an AI program: only a program that has the session of a signed-in person is taken for that person. An AI program that can run commands on the computer can reach everything on it, Sales Suite included.

## The program itself

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | `{ ok, app: "sales-suite", version, busy, busyText }`. `busy` is true while an import, an export, a backup or another long piece of work goes on; wait for it before you stop the program. With a team, `busy` and `busyText` are told only to a request from this computer itself that brings the header `x-desktop-token`; everybody else gets `{ ok, app, version }`. |
| POST | `/api/shutdown` | Stops the program cleanly. Needs the header `x-desktop-token` with the value of the setting `DESKTOP_TOKEN`, and has to come from this computer itself; answers 202. Without that setting nobody can use it. |
| GET | `/api/this-computer` | `{ ai: { node, script } \| null }`: how an AI program on the computer that asks starts the connection. With a team, for a person who is signed in. The paths are those of the computer that answers, so through the door of an office it is always null: the program of a joined computer answers this itself. |
| GET | `/assets/licences.txt` | The licences of the parts that this program is made of. |

Every address that does not start with `/api` gives the web page.

## A team: signing in

A program starts for one person (`solo`). A team is either an office, whose main computer is an installed Sales Suite (`office`), or a server that the team opens in a browser (`server`: the settings `TEAM_SERVER=1` and `PUBLIC_ADDRESS=https://...`, without which such a server does not start). Then:

- A person signs in with a name and a password, and then with a code from an authenticator app or a recovery code. A password has 12 to 256 characters and must not be easy to guess. Only a slow hash of it is kept (scrypt).
- The session is a cookie that pages can't read: `sales-suite-session`, `HttpOnly`, `SameSite=Strict`; on a server `__Host-sales-suite-session` with `Secure`. Each step gives a new one. A session ends after 30 minutes without a click (an admin chooses 15 minutes to 12 hours with the setting `sign-out-after-minutes`) and after 7 days at the latest. A request with the header `x-by-itself: 1`, and `GET /changes`, are no click.
- Wrong tries are counted before anything is checked, and no number of them closes a sign-in for good: after the free tries the next ones wait 30 seconds, then 1, 2, 4, 8, 16 and at most 30 minutes, and a count starts anew after a day without a try (an hour for addresses, invitations and keys). A wait is 429 with `{ message, waitSeconds }` and the header `Retry-After`; `message` says what was wrong too often and when the next try is looked at. A wrong name, a wrong password and a person who is switched off get the same 400.
  - At a browser the person has signed in with before (it holds the cookie `sales-suite-device`, signed for that person and their password), only that browser's own tries count: 5 free. Nothing that others do makes a wait there.
  - Everywhere else a name has 5 free tries from one address, and 20 from all addresses together, to which an address adds only while it has free tries of its own. An address that has used them up counts for that name together with every other such address, 5 free: whoever guesses at one name from many networks gets no more looked at than from one. An address has 50 free tries in an hour for all names together. An IPv6 address counts as its network of 64 bits. So strangers who guess can slow down a person at a new browser, for half an hour at most, and never at a known one.
  - Codes have 5 free tries at a known browser and 5 at all others together; an invitation counts the passwords typed for it by itself; unknown invitations, claim codes and AI keys have 20 free tries in an hour for one address, and an unknown or cancelled AI key 20 for itself.
  - After 20 refused passwords in a row for one name, that person and the admins find a notice behind the bell, once a day at most, and the log has a line. A reset by an admin, `reset-admin` and an invitation that is taken forget every wait of that person.
  - At most two passwords are checked at the same moment and 20 wait, people at a known browser and people who are signed in first. More than that is 503 with `Retry-After`.
- What a session that was left open must not do by itself asks for the person's `password` and a `code` (six figures of the app, or a recovery code) in the body. A code counts as fresh for 5 minutes, for the session it was typed in and for no other: at the second step of the sign-in, or with such a request. There are three kinds:
  - "Proof": the password every time, and the code unless one is fresh. Making an AI key, adding, inviting or switching on an admin, giving somebody the role of an admin, and resetting somebody else's sign-in.
  - "Proof when old": nothing while a code is fresh, and both after that, so that an admin who adds ten people types them once. Adding, inviting or switching on anybody else, another role, manager or sign-in name for somebody, what a role may do, the sharing of an object, and the look at the people after a restore.
  - Always both: turning team mode off and a new connection of an office.

  What is missing is 400 with `errors: [{ field: "password" | "code", code: "NEEDED", message }]`, one entry for each: ask for all of them at once and send the request again.
- A server for a team answers at its `PUBLIC_ADDRESS` only, and at `127.0.0.1:<port>` for `/api/health`. Behind the web server in front of it, the visitor's address is the last entry of `X-Forwarded-For`.
- With a team, a request under `/api` that a browser marks as coming from another page of the same site (`Sec-Fetch-Site: same-site`) gets 403, like one from another website: another program on the same computer, or a neighbour of the server's name, would otherwise ask with the person's session.
- The addresses below are under `/api/team`, take JSON of at most 16 kB, and want the `Origin` header of the page for everything but a GET. Without a team only `/state` answers; the others give 404. None is open to an AI program.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/team/state` | `{ mode, step, team }`. `step`: `in`, `sign-in`, `second-step` (the password was right), `set-up` (the authenticator has to be set up first) or `claim` (a new server without an admin). Open to everybody. |
| POST | `/api/team/sign-in` | `{ loginName, password }` -> `{ step }`. |
| POST | `/api/team/second-step` | `{ code }`: six figures of the app, or a recovery code. Each counts once. -> `{ step: "in" }`. After 5 wrong codes the password has to be given again. |
| POST | `/api/team/sign-out` | Ends the session. |
| PUT | `/api/team/password` | `{ old, next }` -> `{ ok, keysEnded }`: a new password. The person's other sessions and their keys for AI programs end. It must not be made of the person's own name, sign-in name or e-mail, the team's name or the program's. A wrong `old` is 400; the fifth in a row ends every session of the person, and the next ones wait. The same holds wherever the password is asked again. |
| POST | `/api/team/invitation/look` | `{ token }` -> `{ team, name, loginName, what, expiresAt }`, as often as wanted. 404 with the same words for one that was used, is too old, was replaced or never was. The token is never part of an address. |
| POST | `/api/team/invitation` | `{ token, password }` -> `{ step }`. Works once. A new person and a reset password: the password is chosen here. A reset authenticator: the present password. Nobody is signed in by an invitation alone. |
| POST | `/api/team/claim` | `{ code, team, name, loginName, password }` -> `{ step: "set-up" }`: the first admin of a new server, with the code that `claim-code` shows on the server itself. 404 once there is an admin. |
| POST | `/api/team/authenticator` | -> `{ address, secret }`: a new secret for the app, shown once. Somebody who is signed in sends `{ password, code }` with a code of the present app or a recovery code; for 15 minutes after a sign-in with a recovery code the password alone is enough. A half session can't start one for a person who has one. |
| POST | `/api/team/authenticator/confirm` | `{ code }` -> `{ codes, keysEnded }`: the first right code makes the new authenticator count, signs the person in and gives 10 new recovery codes, shown once. Every other session of the person ends, and so do their keys for AI programs. |
| POST | `/api/team/recovery-codes` | `{ password, code }` -> `{ codes }`: new ones; the old ones stop. |

Two commands work on the computer or server itself, never over the network: `node server.mjs claim-code` writes a new code for the first admin and nothing else (it ends with 3 and one sentence when the server has an admin), and `node server.mjs reset-admin [sign-in name]` gives an admin who lost everything one invitation for a new password and a new authenticator; the other admins find a notice about it. In the installed program the main computer has it under Help, "An admin can't sign in…".

## The start of the pages

All paths from here on start with `/api/crm`.

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/session` | The first request of a page: the owner, the app (`?app=`, otherwise Sales), every activated app with icon and color, tabs, objects, the program's texts and the page settings. |  |
| PUT | `/settings` | `{ key, value }`: keeps one setting of the pages. `null` forgets it. A key that begins with `runs-alone:` or `allowed:` is refused (400): that is a yes to an automation, which only the answer to its question writes. |  |
| PUT | `/time-zone` | `{ timeZone, chosen }`: the time zone. `chosen: false` comes from the browser and never replaces one that the person picked. |  |
| GET | `/notices` | What the bell shows, the newest first. |  |
| POST | `/notices/read` | `{ upTo }`: marks this notice and the older ones as read. |  |
| GET | `/objects/:object/describe` | An object with its fields. | Build |
| GET | `/objects/:object/layout` | The page layout and the path of an object. | Build |
| GET | `/address-lists` | The countries, and the states with their country. | Build |
| GET | `/pages/home` | The home page of an app (`?app=`). |  |
| GET | `/pages/app/:pageName` | A page that is opened from a tab, or a utility bar. |  |
| GET | `/pages/record/:object/:id` | A record with its page, layout and buttons. `?preview=<page>&version=` shows a page that is not activated. |  |
| GET | `/apps/own` | The activated apps that were made in the App Builder: `[{ id, name, label, icon, color, description }]`. | Build |
| GET | `/changes` | Which designs changed. `?since=<version>` waits up to 25 seconds for a change: `{ version, designs: [{ kind, name }] }`. Without `since` it tells the version of now at once. In a team only an admin gets all names. Who builds gets no lists, reports, dashboards, templates and folders, which can be private. Everybody else gets the names of objects, fields, apps and tabs that are open to them. | Build |
| GET | `/sample-data` | `{ there }`: whether the made-up test lead is still there. One that got a name or an e-mail address of its own is a real lead and no longer counts. |  |
| DELETE | `/sample-data` | Deletes the made-up test lead for good. |  |
| GET | `/not-sent` | The e-mails that automations, subscriptions and the e-mail window wrote. The program sends none. `?record=<id>` gives those of one record, `?before=<more>` the older ones. |  |
| DELETE | `/not-sent` | Empties that list. |  |

An e-mail in `/not-sent` is `{ id, at, origin, source, to, cc, bcc, subject, text, html, attachments, record }`, and the answer is `{ items, more }`.

## The AI connection

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/ai` | `{ mode: "off" \| "build" \| "records", lastUsed: { client, at } \| null, command: { node, script } \| null }`. `command` holds paths of the computer that answers, so another computer of an office gets null: its own are at `/api/this-computer`. An AI program always gets null. | Build |
| PUT | `/ai` | `{ mode }`: moves the switch. Only the settings page does: a request without the `Origin` header of the page is refused with 403. In a team it is the person's own switch; when it opens the records, the log has a line and the person finds a notice behind the bell. |  |
| GET | `/ai/asks` | What the person's AI program wants to do and does only after a yes: `[{ id, text }]`, the oldest first. Only the person's own, and only for a page: a request with neither the `Origin` header nor `Sec-Fetch-Site: same-origin`, which a browser sends by itself, is refused with 403. |  |
| POST | `/ai/asks` | `{ id, yes }`: the answer. Gives those that still wait. One that was answered or is too old does nothing. Without the `Origin` header of the page it is refused with 403. |  |
| GET | `/ai/names` | The apps with their tabs, the objects, the reports and the dashboards that are open to the person, by name, and whether the person may build: `{ builds, apps, objects, reports, dashboards }`. | Build |
| GET | `/ai/names/:object` | The lists and the reports about an object: `{ lists, reports }`. | Build |
| GET | `/ai/plan` | `{ text }`: the plan that the AI program keeps for its work. | Build |
| PUT | `/ai/plan` | `{ text }`: saves the plan. | Build |

## Records

| Method | Path | Purpose | AI |
|---|---|---|---|
| POST | `/query` | Records by object, fields, filters, order and search. | Records |
| POST | `/query/groups` | Counts and adds up records by a field, for the charts and the board. | Records |
| POST | `/records/:object` | Makes a record: `{ values, allowDuplicate }`. | Records |
| PATCH | `/records/:object` | Changes several records: `{ updates: [{ id, values, lastModified }] }`. |  |
| GET | `/records/:object/new-defaults` | What a new record starts with. `?parent=<id>&action=<quick action>` |  |
| POST | `/records/:object/duplicates` | Records that look like these values. | Records |
| GET | `/records/:object/:id` | One record. `?fields=` picks fields, also through lookups such as `Account.Name`. | Records |
| PATCH | `/records/:object/:id` | Changes one record. With `lastModified`, 409 when it was saved in between. | Records |
| GET | `/records/:object/:id/goes-along` | `{ ofOthers, said }`: how many records of other people, which the person sees and can't delete, go to the recycle bin with this one, and the sentence for the window. What the person can't see is not counted, and the sentence is the same whether there is any or not. `said` is null for an admin, for one person alone, and where nothing can hang on such a record. |  |
| DELETE | `/records/:object/:id` | Moves a record to the recycle bin. |  |
| POST | `/records/:object/:id/undelete` | Brings a record back from the recycle bin. |  |
| POST | `/records/:object/:id/clone-defaults` | What a copy of the record starts with. |  |
| GET | `/records/:object/:id/history` | The changes of the fields whose history is kept, and every value that an AI program wrote over. `throughAi` marks those of an AI program. | Records |
| GET | `/recycle-bin` | What was deleted in the last 15 days. `?search=&show=` |  |
| GET | `/recent` | The records opened last. `?object=` takes one object or several, with commas. |  |
| PUT | `/labels` | `{ recordIds, labelIds, newLabels, replace }`: puts labels on records. |  |
| GET | `/actions/:name` | A button or quick action. |  |
| POST | `/actions/:name` | Runs a quick action: `{ recordId, values, lastModified }`. |  |
| GET | `/leads/convert-settings` | What converting a lead copies. In a team also `takes`: the new records that the lead's notes, files, tasks and e-mails go to. |  |
| POST | `/leads/:id/convert` | Turns a lead into an account, a contact and an opportunity. `showToAll: true` takes the lead's notes, files, tasks and e-mails to all of them, whoever reads them. |  |
| GET | `/lookup/:object/:field` | Records for a lookup field while you type. `?q=&recordId=` |  |
| POST | `/lookup/:object/:field` | The same, with the values of the form for a lookup filter. |  |
| POST | `/lookup/:object/:field/all` | All results, for the lookup window. |  |
| GET | `/search` | The search over all objects. `?q=&object=&offset=` | Records |
| GET | `/search/suggest` | The first results while you type. |  |

## List views

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/lists/:object` | The list views of an object, and how its lists start out. |  |
| POST | `/lists/:object` | Makes a list view: `{ label, name, body, shared }`. |  |
| PUT | `/lists/:object/:name` | Changes a list view. |  |
| DELETE | `/lists/:object/:name` | Deletes a list view. |  |
| POST | `/lists/:object/:name/pin` | `{ pinned }`: the list that opens first. |  |
| POST | `/lists/:object/:name/query` | The records of a list view, with a search, filters and order for this visit. |  |
| POST | `/intelligence/:object/query` | The Intelligence View: figures and records of leads, contacts or accounts. |  |
| PUT | `/intelligence/:object/:id/important` | `{ important }`: marks a record as important. |  |

## Activities, files, feed, notes, calendar and campaigns

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/activities/:recordId` | The timeline of a record. `?filter=&before=` |  |
| POST | `/emails` | Writes an e-mail down on a record. It is not sent. |  |
| GET | `/email-templates` | The e-mail templates. |  |
| POST | `/email-templates` | Makes an e-mail template. |  |
| PUT | `/email-templates/:id` | Changes an e-mail template. |  |
| DELETE | `/email-templates/:id` | Deletes an e-mail template. |  |
| GET | `/files` | The files of a record. `?recordId=` |  |
| POST | `/files` | Uploads a file, with `recordId` when it belongs to a record. A file over 9 MB comes in parts: `uploadId` (a uuid), `part` and `parts`; at most 50 MB in all. |  |
| GET | `/files/:id/content` | The file itself. |  |
| DELETE | `/files/:id` | Deletes a file. |  |
| GET | `/feed/:recordId` | The feed of a record, or of everything with `all`. `?from=&sort=&show=&q=&before=` |  |
| POST | `/feed/:recordId` | Writes a post, also with a poll. |  |
| POST | `/feed/posts/:id/comments` | Writes a comment. |  |
| POST | `/feed/posts/:id/like` | Likes a post. |  |
| DELETE | `/feed/posts/:id/like` | Takes the like back. |  |
| POST | `/feed/posts/:id/vote` | `{ choiceId }`: votes in a poll. |  |
| DELETE | `/feed/posts/:id` | Deletes a post. |  |
| GET | `/following/:id` | `{ following }`: whether you follow a record. |  |
| PUT | `/following/:id` | Follows a record. |  |
| DELETE | `/following/:id` | Stops following a record. |  |
| GET | `/favorites` | The favorites. |  |
| PUT | `/favorites` | `{ favorites }`: saves the whole list. |  |
| GET | `/notes` | The notes. `?list=recent\|all` |  |
| GET | `/notes/:id` | One note. |  |
| PUT | `/notes/:id/records` | `{ recordIds }`: the records that a note is on. |  |
| PUT | `/notes/:id/shares` | `{ people: [{ id, mayEdit }] }`: the people that a note is shared with. Only its writer. |  |
| GET | `/notes/:id/versions` | The earlier versions of a note. |  |
| GET | `/notes/:id/versions/:version` | One earlier version. |  |
| POST | `/notes/:id/versions/:version/restore` | Goes back to an earlier version. |  |
| POST | `/notes/:id/pictures` | Uploads a picture for a note. |  |
| GET | `/notes/pictures/:picture` | A picture of a note. |  |
| GET | `/calendars` | The calendars, and which ones are hidden. |  |
| GET | `/calendars/items` | What stands in the calendar. `?from=&to=` are days. |  |
| PUT | `/calendars/settings` | `{ hidden }`: the calendars that are not shown. |  |
| POST | `/calendars` | Makes a calendar from the date fields of an object. |  |
| PUT | `/calendars/:id` | Changes such a calendar. |  |
| DELETE | `/calendars/:id` | Deletes such a calendar. The records stay. |  |
| POST | `/campaigns/:id/members` | Adds leads or contacts to a campaign. |  |
| POST | `/campaigns/:id/members/status` | Changes the status of members. |  |
| POST | `/campaigns/:id/members/remove` | Takes members out. |  |
| POST | `/actionable-lists/:id/members` | Adds records to an actionable list. |  |

## Reports and dashboards

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/reports` | The reports. | Records |
| POST | `/reports/run` | Runs a report by `name`, or one that is being edited as `body`. | Records |
| GET | `/reports/:name` | Runs a report. | Records |
| GET | `/reports/:name/design` | The design of a report. | Records |
| POST | `/reports/:name/viewed` | Notes that a report was opened, for "Recent". |  |
| GET | `/report-types/:name` | The fields that a report type offers. | Build |
| GET | `/report-folders/:kind` | The folders of reports (`report`) or dashboards (`dashboard`). |  |
| GET | `/dashboards` | The dashboards. |  |
| GET | `/dashboards/:name` | A dashboard with its last figures. `?filters=` |  |
| POST | `/dashboards/:name/refresh` | Works the figures out again. |  |
| POST | `/dashboards/:name/viewed` | Notes that a dashboard was opened. |  |
| GET | `/subscriptions` | Every subscription to a report or dashboard. |  |
| GET | `/subscriptions/:kind/:name` | The subscription to one report or dashboard. |  |
| PUT | `/subscriptions/:kind/:name` | Subscribes. At the set time the figures are written down as an e-mail in `/not-sent`. |  |
| DELETE | `/subscriptions/:kind/:name` | Ends a subscription. |  |

## Automations with screens

| Method | Path | Purpose | AI |
|---|---|---|---|
| POST | `/flows/:name/start` | Starts an automation: `{ recordId, inputs, place }`. `place` says where the person started it: `{ kind: "button" or "quickAction", name }`, or `{ kind: "page", name, part }` with the identifier of the part. `record` in it is the record that is open there, when there is one. For a button or a quick action that a part of a page shows, `page` and `part` say which. The answer can be a `question: { text, confirmed }` with nothing kept (see "Requests of an AI program"): the same request with this `confirmed` says yes. |  |
| GET | `/flows/waiting` | The automations that stopped before a deletion and wait for your yes: `{ id, text, confirmed }` for each. In a team: admin. |  |
| POST | `/flows/waiting` | Answers one: `{ id, confirmed, goOn }`. In a team: admin. `goOn: false` ends the runs that wait. Gives those that still wait. A yes that comes too late, because an AI program changed something or more runs wait by now, does nothing, and the question comes again. |  |
| POST | `/flows/runs/:runId/:step` | Goes on with it. `:step` is `next`, `previous`, `finish` or `refresh`. This step can bring a `question` as well: the run then stays on its screen, and the same request with `confirmed` says yes. |  |

## Import and export

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/data/imports` | The imports, the newest first. |  |
| POST | `/data/imports` | Uploads a file to import (CSV or Excel). |  |
| GET | `/data/imports/:id` | One import: its step, its progress, its preview and its problems. |  |
| PUT | `/data/imports/:id/plan` | Which column goes into which field, and how. |  |
| POST | `/data/imports/:id/preview` | Tries the import without saving. |  |
| POST | `/data/imports/:id/run` | Starts the import. |  |
| POST | `/data/imports/:id/undo` | Takes the import back. |  |
| POST | `/data/imports/:id/cancel` | Stops the import. The rows before that stay. |  |
| GET | `/data/imports/:id/results` | The rows with their results as CSV. `?which=all\|succeeded\|failed` |  |
| GET | `/data/import-fields/:object` | The fields that an import can fill. |  |
| GET | `/data/import-maps` | The saved assignments of columns. |  |
| PUT | `/data/import-maps` | Saves one. |  |
| DELETE | `/data/import-maps/:id` | Deletes one. |  |
| GET | `/data/exports` | The exports, the newest first. |  |
| POST | `/data/exports` | Exports a list, a report or records as CSV or Excel. |  |
| POST | `/data/exports/full` | Exports all data: one zip with a CSV for each object. |  |
| GET | `/data/exports/:id` | One export. |  |
| GET | `/data/exports/:id/file` | The file. It is there for 48 hours. |  |
| GET | `/data/export-schedule` | The weekly export of all data. It is off at first. |  |
| PUT | `/data/export-schedule` | `{ on, weekday }` |  |

## A team: people, sessions, history and keys

Without a team these give 404, except the two lists, which are empty, and the four under `/team/office/on` and `/team/office/earlier`. "Admin": for admins only, 403 for everybody else. "Proof" and "Proof when old": the person's `password` and `code`, as described above.

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/team/people` | Admin. Everybody of the team: name, sign-in name, role, manager, apps, state (`invited`, `active`, `off`), whether they have an authenticator, when they were last seen, until when their invitation is open, and how many records they own. |  |
| POST | `/team/people` | Admin. `{ firstName, lastName, loginName, email, title, phone, role, managerId, apps }` -> `{ person, text, expiresAt }`. `text` is the invitation, shown once: on a server an address with the token behind `#`, in an office the text for "Join a team". It is good for 72 hours. Proof for a new admin, proof when old for anybody else. The other admins and you find a notice. |  |
| PATCH | `/team/people/:id` | Admin. Any of the same fields. The last admin who can sign in keeps the role (409). Proof for giving somebody the role of an admin, proof when old for any other role, for another sign-in name and for another manager, who sees the person's records. The person finds a notice about their new role or manager, and so do the other admins; whoever made an admin finds one too, and so does the new manager. |  |
| POST | `/team/people/:id/invite` | Admin. A new invitation for somebody who has not joined yet; the one before stops. 409 for somebody who has joined. Proof when the person is an admin, proof when old for anybody else. The other admins and you find a notice. |  |
| DELETE | `/team/people/:id/invite` | Admin. Takes back the invitation the person has not used yet, also the one that followed a reset: it lets nobody in any more. Answers with the person. 409 when no invitation is open: it was used already, or it is over. |  |
| POST | `/team/people/:id/reset` | Admin. `{ what: "password" \| "authenticator" }` -> a new invitation, good for 24 hours. What is reset is worth nothing at once, the person's sessions, invitations and AI keys end, and every wait for their name is forgotten: the invitation works whoever guessed before. Proof. |  |
| GET | `/team/people/:id/closed-to/:to` | Admin. `{ records, said, privateOnes, saidOfPrivate }`: how many of the person's records `to` could not open if they were theirs, and the sentence for the window that switches the person off. `privateOnes`: how many private events and notes of the person, and notes on no record, `to` can't read now and could read as their owner, with its own sentence. |  |
| POST | `/team/people/:id/off` | Admin. `{ giveTo: id \| null }`: switches the person off. Their sessions and AI keys end at once, and their records go to `giveTo` or stay theirs. The last admin who can sign in can't be switched off (409). |  |
| POST | `/team/people/:id/on` | Admin. Switches the person on again, with the password and authenticator they had. Proof when the person is an admin, proof when old for anybody else. The other admins and you find a notice. |  |
| GET | `/team/people/:id/sessions` | Admin. Where the person is signed in. |  |
| GET | `/team/sessions` | Where you are signed in: `{ id, device, address, startedAt, lastSeenAt, current }`. |  |
| DELETE | `/team/sessions` | Signs you out everywhere but here -> `{ ended, keysEnded }`. Your keys for AI programs end too, unless the body says `{ keys: false }`. |  |
| DELETE | `/team/sessions/:id` | Ends one of your sessions. |  |
| GET | `/team/log` | Admin. `?before=&who=&what=&limit=` -> `{ lines, more }`: who signed in or was refused, and what was changed about people, keys and the team, the newest first. No page changes or deletes a line. |  |
| GET | `/team/ai-keys` | Your keys for AI programs: `{ id, label, person, madeAt, lastUsedAt, lastClient }`. `?all=1`: everybody's, for an admin. |  |
| POST | `/team/ai-keys` | `{ label }` and proof -> `{ key, row }`. The key is shown this once; the server keeps a hash of it. At most 20 for a person. The person finds a notice behind the bell for each new key, and the log has a line. |  |
| DELETE | `/team/ai-keys/:id` | Cancels a key of yours; an admin cancels anybody's. |  |
| POST | `/team/office/on` | `{ team, name, loginName, password, again }` -> `{ address, secret, start }`: begins turning team mode on in the installed program, with the secret for your authenticator app. `start` names this start: the two requests that follow send it back, and with another one they are 409, so that a second window can't finish what this one began. Only the last start counts. Nothing is changed yet, and the program goes on for one person. `again`: the ids of people of a team before who may sign in again; without it nobody but you. 409 when a team is on already or can't be turned on here. A start that is not finished within 15 minutes is forgotten. |  |
| POST | `/team/office/on/confirm` | `{ code, start }` -> `{ codes }`: the first code of the app. Gives your 10 recovery codes, shown once. Still nothing is changed. |  |
| POST | `/team/office/on/finish` | `{ start }` -> `{ step: "in" }`: after the recovery codes were shown. Only now team mode is on: you are its first admin and signed in, and from then on everybody signs in, on this computer too. |  |
| GET | `/team/office/earlier` | The people of a team that was turned off here before: `{ id, name, loginName, role, admin, state }`. Whoever is not named in `again` is switched off when the team is turned on, and the log says who. |  |
| GET | `/team/after-restore` | Admin. After a backup made in a team was restored: `{ backupMadeAt, restoredAt, people }` with the people as in `/team/people`; `null` when there is nothing to look at. Until an admin has answered, nobody else signs in: in an office an admin at the main computer itself, on a server every admin or the one named at the restore. `GET /api/team/state` says `afterRestore: true` to an admin meanwhile. |  |
| POST | `/team/after-restore/seen` | Admin. `{ off: [ids] }` -> `{ ok, switchedOff }`: the admin has looked at the people and switches some off. The sign-in is open to everybody again, and the log has a line. Proof when old. 409 when there is nothing to look at; nobody switches themself off here (400), and anything but a list of ids is 400 and opens nothing. |  |
| POST | `/team/office/off` | Admin. `{ password, code }`: back to one person. Everybody's sessions, invitations and AI keys end. A server for a team stays one (409). |  |

## The daily backup

A backup is one ZIP file with everything: records, files, designs and people. It never goes over the network, and no address restores one: the desktop program does that, or `node server.mjs restore <file>` on the server itself. For admins; alone, that is you.

A backup made in a team brings back passwords, authenticators, roles and who was switched off as they were on its day; sessions, invitations and AI keys are not in it. After such a restore only an admin signs in until one has looked at the list of people (`/team/after-restore` above). On a server `restore <file> --admin=<sign-in name>` lets only that admin in first, and when the backup has more than one admin who can sign in, `restore` without it stops before anything is changed (exit code 1) and says what to type. `check <file>` ends with `Admins who can sign in: dana, mia` for a team's backup that has any.

| Method | Path | Purpose | AI |
|---|---|---|---|
| PUT | `/team/backup` | `{ folder, hour, keep }`: where the daily backup goes, from which hour on it is made, and of how many days the files stay. `folder: null` switches it off. Refused when the folder is not there or can't be written to. |  |
| POST | `/team/backup/now` | Makes one now and answers when it is done. `backup.last` in the answer says how it went. |  |

## Roles, sharing and giving records

Where several people work with one Sales Suite, each has a role, and each object with owners has a sharing. `docs/TEAM-RIGHTS.md` says what they mean. A person working alone has every right. The shapes are in `packages/platform/src/team-api.ts`.

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/team/roles` | The roles with their rights, and every object with its sharing. For admins. |  |
| PUT | `/team/roles/:id` | `{ objects, others, program }`: the rights of one role. The role of the admins can't be changed. For admins. Proof when old. The other admins find a notice of what changed, and everybody who has the role finds one that says it changed. |  |
| PUT | `/team/sharing/:object` | `{ sharing }`: `private`, `read` or `edit`. For admins. Proof when old. The other admins find a notice of what changed. |  |
| POST | `/team/give` | `{ object, ids, to }`: gives up to 1,000 records to somebody. The answer counts what was given and what was left as it is; it never says which. |  |
| POST | `/team/give-in-turn` | `{ object, ids }`: the same, handed round the people who take turns for this object. |  |
| GET | `/team/turns/:object` | Who takes turns for this object, who is next, and whether new records without a chosen owner go round by themselves. |  |
| PUT | `/team/turns/:object` | `{ people, newOnes }`. For admins. |  |
| GET | `/team/names` | `{ id, name, active, inTeam }` of everybody who works here; `inTeam` says whether the person is below the one who asks. |  |

## A team in one office

The main computer of an office lets the other computers of its team in through a second door, which only opens in private networks. These addresses show its state. For admins; alone, that is you. Turning the team on and off belongs to the sign-in.

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/team/office` | `{ mode, canTurnOn, computerName, reachable, problem, keepAwake, backup, computers, waits, otherNetwork, otherNetworks, atMainComputer, looking, firewallHint }`. `reachable` says whether the others can come in now. If not, `problem` is one sentence with what to do. `computers` lists the computers somebody of the team signed in at, and when last. `waits`: what an admin has to say at the main computer before the door opens: `"main-computer"` (the data came from another computer, in a backup or a copy of its folder, see `/team/office/here`), `"same-computer"` (what this computer remembered about its office is lost, or it can't be told from a copy of itself at this start, see `/team/office/here`), `"network"` (another network than the office, see `/team/office/network`) or null. `otherNetwork`: the computer is in a network that nobody has called the office. `otherNetworks`: each of these networks as `{ card, range, address }`, to ask about one at a time. While `waits` is `"main-computer"` or `"same-computer"`, they are the networks that the answer can take with it, and the question names them. `atMainComputer`: true when the answer went to the main computer itself, where alone the next three and the backup folder are changed. It answers at once with what is known; `looking: true` means the network is being looked at right now, so ask once more in a moment. `firewallHint`: what the computer's own firewall will ask when the others are let in for the first time, or null. |  |
| PUT | `/team/office` | `{ keepAwake }`: whether this computer stays awake for the others while it is plugged in. Answers like the GET. 503 when it could not be written down on this computer. |  |
| GET | `/team/office/connection` | `{ text }`: the text for "Join a team" without an invitation in it, for somebody of the team who connects one more computer. They still sign in. Refused where there is no office, (409) while the computer waits for an admin's word about the main computer, and (503) while the computer can't read what it remembers about its office. |  |
| POST | `/team/office/here` | "This is the main computer now", for data that came from another computer in a backup or in a copy of its folder. The computer makes a certificate of its own and opens its door; everybody joins again with a new text. Answers like the GET. Only when the old main computer stays off for good. With `{ same: true }`, while `waits` is `"same-computer"`: "This is still the main computer". The certificate stays and nobody joins again; 409 when the data names another main computer. Both take `networks`, the entries of `otherNetworks` that the question named: these are networks of the office from then on. No other network is taken, and without `networks` none, so `waits` is `"network"` afterwards. |  |
| POST | `/team/office/network` | `{ card, address, range }`, one entry of `otherNetworks` as it was shown: "This is our office network". That network counts as the office from now on, and the door opens there. A yes counts for one network: with less than the three, 409 when what was sent fits more than one. Answers like the GET. |  |
| POST | `/team/office/new-connection` | `{ password, code }`: a new certificate and a new id of the team, for when a backup was lost or a computer that had joined was stolen. Every session but your own ends. Nobody who joined before gets in until they have left the team, joined again with a new text and signed in again. Answers like the GET. |  |

The last three, and `PUT /team/backup`, are done at the main computer itself: through the door for the other computers they give 403. The three are written into the history as `office-changed`, when they changed something.

The certificate of that door belongs to the computer that made it. Data that comes to another computer opens no door there until an admin says at that computer that it is the main computer now: in a backup, in a copy of the data folder or of the whole disk, or on a computer that was a main computer before. It then makes a certificate of its own, so the two are never taken for each other. A computer knows itself by a mark of its machine, of which it keeps only a hash, and the data of the team names its main computer. When that mark can't be read, a working office stays open.

The door opens only in a network that an admin has called the office: the one the team was turned on in, and each one confirmed later with `/team/office/network`. A network is known by its range of addresses and the hardware address of its router, so a new router makes a new network. A router that can't be seen for more than a moment shuts the door until it is seen again or an admin says that this is the office. While the system can't be asked for its routers at all, an open door stays open and a shut one stays shut.

## The App Builder

A design is everything that can be changed in the App Builder: an object, a field, a page, a layout, a list view, an automation, a report and so on. `:kind` is the kind of a design. Each save makes a new version, and nothing changes for the pages before a version is activated.

| Method | Path | Purpose | AI |
|---|---|---|---|
| GET | `/builder/designs` | The designs of one kind. `?kind=&object=`: with an object only those about it, also its pages, reports and automations | Build |
| POST | `/builder/designs` | Makes a design. 400 with a sentence for each name in it that leads nowhere: a field of a list view or compact layout, a tab or icon of an app, a report of a dashboard, a text or setting that the program doesn't read. | Build |
| POST | `/builder/designs/check` | Says what a save would say, without saving: `{ kind, name, label, body }` gives `{ problems: [{ severity, message, at }] }`. | Build |
| GET | `/builder/designs/:kind/:name` | One design. `?version=` gives an earlier one. `takesOut` of the newest one says in a sentence where a click leads out of Sales Suite and which fields go along, or is null. | Build |
| PUT | `/builder/designs/:kind/:name` | Saves a design. `baseVersion` is the version the work started from. The same names are checked; what the design had before may stay. | Build |
| DELETE | `/builder/designs/:kind/:name` | Moves a design to the bin. 409 when something still needs it. | Build |
| POST | `/builder/designs/:kind/:name/activate` | `{ version }` puts a version into use, `null` switches the design off. `assignment` says where a page is used. Refused for an AI program when it is an automation that deletes records, changes records it picks by conditions, or is started by a schedule and writes anything. | Build |
| POST | `/builder/designs/:kind/:name/clone` | Makes a copy. | Build |
| POST | `/builder/designs/:kind/:name/rename` | `{ name, label, pluralLabel }`, each optional: gives a design another name or label. An object without `pluralLabel` gets the usual plural of its new label. | Build |
| POST | `/builder/designs/:kind/:name/restore` | `{ version }`: goes back to an earlier version. | Build |
| GET | `/builder/designs/:kind/:name/versions` | The versions of a design. | Build |
| GET | `/builder/history` | Who changed what and when. `?kind=&name=&object=&by=&from=&to=&before=` `changes` holds `{ what, before, after }` in the words of the App Builder: labels, never internal names or code. `throughAi` marks the changes of an AI program; where a click in such a design takes values out of Sales Suite, `summary` says so. | Build |
| POST | `/builder/history/:id/restore` | Goes back to how a design was after that change. | Build |
| GET | `/builder/bin` | The deleted designs. `?kind=&object=` `expiresAt` says when one is erased by itself; it is null, and `throughAi` is true, for one that an AI program deleted. | Build |
| POST | `/builder/bin/:id/restore` | Brings a design back. | Build |
| POST | `/builder/bin/:id/erase` | Erases a design for good, an object together with its records. |  |
| GET | `/builder/uses` | Where a design is used. `?kind=&name=&value=` | Build |
| POST | `/builder/uses/take-out` | Takes a design out of the places that use it. | Build |
| POST | `/builder/apps/:app/delete-check` | What goes along when an app is deleted, and what stays. | Build |
| POST | `/builder/apps/:app/delete` | `{ parts, switchOff }`: moves an app and the chosen parts to the bin. | Build |
| POST | `/builder/objects` | Makes an object with its tab, layout and list view. | Build |
| POST | `/builder/objects/:object/delete-check` | What stops deleting an object, and how many records it has. | Build |
| POST | `/builder/fields/:object` | Makes a field and puts it on the layouts. A field for money or percent holds two decimal places unless `scale` says otherwise. | Build |
| POST | `/builder/fields/:object/:name/preview-change` | What a change of a field's type would do to the stored values. |  |
| POST | `/builder/fields/:object/:name/replace-value` | Replaces a value of a picklist on every record. |  |
| POST | `/builder/fields/:object/:name/delete-check` | Where a field is used, and how many records have a value in it. Your own calendars that go by it are named as well. | Build |
| POST | `/builder/formula/check` | Checks a formula. | Build |
| GET | `/builder/formula/functions` | The functions for formulas. | Build |
| POST | `/builder/pages/analyze` | Advice on a page. | Build |
| GET | `/builder/report-types` | The report types. | Build |
| GET | `/builder/report-types/:name` | One report type with its fields. | Build |
| POST | `/builder/reports/validate` | Checks a report or a dashboard. | Build |
| POST | `/builder/dashboards/preview` | The figures of a dashboard that is being edited. |  |
| POST | `/builder/flows/validate` | Checks an automation. | Build |
| POST | `/builder/flows/debug` | Tries an automation and tells each step. Without `version` the active version runs, or the newest when none is active. With `rollback` every change is undone. Without it the answer can be a `question` with nothing kept, as at `/flows/:name/start`. An AI program can only try it on made-up values, with rollback, and it finds no record that is there. In a team, a try by somebody who is no admin reaches only the records that this person reaches. | Build |
| GET | `/builder/flows/actions` | The actions that an automation can use. | Build |
| GET | `/builder/flows/runs` | The last runs of automations that failed. `?flow=&limit=` |  |
| GET | `/builder/flows/triggers` | The automations that run when a record of `?object=` is saved, in their order. | Build |
| PUT | `/builder/flows/triggers` | Changes that order. | Build |
| GET | `/builder/health` | The jobs, the size of the data, and automations that failed. |  |
