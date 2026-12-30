# Who may see and do what in a team

This page says what the rules are when several people work with one Sales Suite, and where in the server each rule is
held. Where one person works alone (mode `solo`) none of it applies: that person has every right, and the program
answers as it always did.

## 1. The rules in plain words

### 1.1 What a person has

Each person has one **role**. A role says, for every object, which of six things its people may do with records of it:
**see, create, edit, delete, import, export**. Without "see" the other five are not there either. Beside the objects a
role has three rights for the program: **builder** (change the program in the App Builder), **reports** (look at
reports and dashboards) and **transfer** (give records of other people to somebody).

Three roles come with a team. They can be changed, except Admin.

| Role | Records | Program |
|---|---|---|
| Admin | everything, of everybody | everything; sets up the team |
| Manager | see, create, edit, delete, import, export | reports, transfer |
| Rep | see, create, edit, delete | reports |

A person can have a **manager**. Everybody below a person, at any depth, is their **team**. A person can be limited to
some **apps**; an object that belongs to an app the person does not have is closed to them, and so is the app itself.
The App Builder counts as an app: it opens only to somebody who has the right `builder` and the app.

**Whoever may use the App Builder can reach every record through what they build. Give it only to people you would
make an admin.** An automation that a save starts runs as the server and reads and changes every record, so the person
who builds it decides what it copies where. Two things are held all the same for a builder who is no admin: trying an
automation out ("Debug") reaches only the records that this person reaches, and only an admin changes which roles a
field is hidden from or locked for (`access` of a field).

What a person may do is worked out again for every request and for every piece of work done later in their name. A
change of a role, a manager, the sharing or the apps holds from the next request on.

### 1.2 Which records

A role says *what* may be done with records of an object. *Which* records depends on who owns them and on the
**sharing** of the object, which an admin sets for each object that has owners:

| Sharing | See | Edit | Delete |
|---|---|---|---|
| private (the start for all but Account and Contact) | own records and those of one's team | the same | the same |
| read (the start for Account and Contact) | every record | own and team | own and team |
| edit | every record | every record | own and team |

An admin sees and does everything.

Not every object has an owner of its own. What the program does with the others:

| Kind | Objects | Who sees a record | Who changes or deletes it |
|---|---|---|---|
| Has an owner | Lead, Account, Contact, Opportunity, Campaign, objects made in the App Builder, and others | as the table above | as the table above |
| Is about another record | Task, Event, Note | its owner and their managers; and everybody who sees a record it is about (for an event also who was invited, for a note every record it is on). Not an event or a note that is private: see below | its owner and their managers, or everybody where the sharing of Task, Event or Note says "edit". Not an event or a note that is private: see below |
| Hangs on other records | a post and a comment, a file and its versions, a link of a file, a kept e-mail, a campaign member, a contact role, a member of an actionable list, an invitation to an event, a topic on a record, a "follow"; an object from the App Builder with a master-detail field | whoever sees a record it hangs on; while it hangs on nothing, its maker | whoever may edit the record it hangs on. A post or a comment: only its writer. A file: its maker, or whoever may edit every record it is on. A campaign member: by the campaign. A contact role: by the opportunity |
| One's own | personal labels | only the person | only the person |
| For everybody | User, Topic, objects made in the App Builder without an owner | everybody | a User record: only one's own; others as the role says |

**Private events and private notes.** An event and a note have the box "Private" (`IsPrivate`). Only the owner of the
record ticks or clears it (403 for anybody else who may change the record). The owner is who it was before the save:
somebody who takes a record can't close or open it in the same save.

- A private event is there for its owner, who alone changes and deletes it, and for the people who were invited to it,
  who read it. The managers above the owner don't see it, and neither does somebody who sees the record it is about.
- A private note is there for its writer and for the single people the writer shared it with
  (`PUT /notes/:id/shares`, kept in `crm_note_shares`). Each of them reads it, or with "may change" also changes its
  words: the title and the text, nothing else. Only the writer shares it, ticks or clears the box, deletes it, gives
  it to somebody else and puts it on a record or takes it off.
- Somebody who has a note only because it was shared with them changes its title and its text on every way: a save
  from a page, from their AI program or from an import, `POST /team/give`, `PUT /notes/:id/records` and an
  automation with screens that they click through are refused with "You can change only the title and the text of a
  note that was shared with you." This also holds for a note that is not private and is shared as well. The people
  of the writer's own side (the managers above, or everybody where the sharing of Note says so) change a note that
  is on a record as their role lets them, but for the box. `NoteView` says what the person may do: `mayEdit`,
  `mayMove`, `mayDelete`.
- A note that is on no record is the same without the box: its writer's and of the people it is shared with, whatever
  the sharing of Note says. Put on a record it is seen by everybody who sees that record, unless it is private. A
  note that is shared stays open to those people also when it is not private.
- For everybody else such an event or note is not there (1.3): in lists, the search, the timeline of the record, the
  calendar (no time is shown as taken), counts of activities, reports, exports, the history, earlier versions and
  pictures of a note, and for their AI program. What hangs on it (invitations, files, posts) goes by it.
- An admin sees them like every other record (see 4).
- Where one person works alone the box is on no page: the field is hidden for the role `owner`.

Two choices of the App Builder decide the kind of an own object, and both are told to the admins:

- **Whether records have an owner** is chosen when the object is made and can't be changed afterwards, for no object
  and by nobody: taking the owners away later would open every record to everybody. A new object without owners is
  written into the team's log with the person who made it. An object of the program that has no owner and no line in
  the table above is closed to everybody but admins.
- **Only a master-detail field** makes the records of an own object hang on others. An ordinary lookup changes nothing
  about who sees a record, also when it deletes the record along with the one it names: private stays private, and
  the owner keeps the record. When an own object begins to go by a master, the team's log says so. On an object that
  has records, also in the recycle bin, only an admin adds a master-detail field, turns a lookup into one, points one
  at another object or brings one back from the bin: 403 "Only an admin can make the records of this object go by
  another record." for everybody else who may build. Without records anybody who may build does it.

### 1.3 A record that a person may not see is not there

- Opening, changing, deleting or bringing back a record out of reach answers exactly as an id that never was, word for
  word, in every route. In a save of several records each such row is refused by itself with the answer of an unknown
  id; the other rows are saved.
- An object that the role does not see, or whose app is off for the person, answers exactly as an object that does not
  exist: its records, its description, its lists, its page, its tab, its report types.
- A lookup that points at a record out of reach shows the fixed words `A record you can't open`. The id stays in the
  value, so saving the record changes nothing about it. No name is shown, in lists, on the record, in reports, in
  exports or in the history.
- A lookup can't be pointed at a record out of reach: the save answers as for a record that is gone.
- Counts, sums, groups, search, recent records, duplicates, the feed, the timeline, calendars, files and notes never
  take in a record out of reach. A filter or a sort through a lookup finds nothing of a record behind it.
- A unique field tells only what the database must tell: that the value is taken. The duplicate check shows only
  records the person sees.
- Seeing a record and not being allowed to change it is no secret: that answers 403 with a sentence.

### 1.4 Owners

- A new record belongs to the person who makes it. Choosing somebody else as owner at that moment needs `transfer`, or
  an object whose sharing is "edit".
- One's own record can be given to anybody who works here, whose role sees the object and for whom its app is on. Afterwards it may be out of
  the giver's reach: the answer to that save is the id alone, and the next request finds nothing.
- Giving away or taking a record of somebody else needs `transfer` (and the record must be in reach for editing). Being
  allowed to edit every record through the sharing "edit" does not include changing its owner.
- Nobody, also no admin, gives a record to a person who is switched off, whose role does not see the object, or for
  whom the app of the object is off.
- **Taking turns.** An admin can make a list of people for an object. `Give in turn` hands a list of records round. With
  "also for new records", a record that a person makes on a page without choosing an owner goes to the next one. A
  request that names the person's own id means "mine". Records from an import or from an automation are not handed
  round by themselves. People who are switched off are skipped, and so is everybody who can't open records of the
  object at that moment (their role lost it, or its app is off for them); the list itself takes only people who can
  open them, and says who can't. The list moves on only for records that are really given: what the person may not
  give away (without `transfer`, a record of somebody else) takes no turn, and a save that is refused gives its turn
  back.
- When a person is switched off, the part that keeps the people gives everything they own to somebody else
  (`giveAll`), the records in the recycle bin too. This is the server's own work and asks no right of the receiver.
  The window therefore says before the button is pressed what the chosen person can't open ("Ben can't open
  opportunities: 14 records will belong to somebody who can't see them.", `GET /team/people/:id/closed-to/:to`):
  such records are found only by admins and by managers above the receiver whose role opens them. The private events
  and notes of the person, and their notes on no record, go to the receiver like everything else, and the receiver is
  their owner from then on. The same answer therefore counts those that the receiver can't read now and names them in a
  second sentence ("3 private events and notes go to Ben, who can then read them.", `privateOnes`, `saidOfPrivate`).
  What the receiver reads already is not in the number: a note that was shared with them, an event they are invited
  to, and all of it for an admin. Neither is a kind the receiver can't open, nor what is in the recycle bin.

### 1.5 Work that is done later

- **Automations** that a save starts run as the server, for every object: a person's save must not fail because of a
  record they can't see. Nothing of a record out of reach comes back to the person from them.
- **Automations with screens**, and what a button starts, read and save with the person's reach, also when they wait
  and go on later. If the person is switched off meanwhile, the automation stops, and the list of failed automations
  says so.
- **Questions before an automation deletes** (asked once an AI program has changed something): at the screen they name
  only what the person can open and count the rest in one line; the yes is that person's alone. What stopped with nobody
  at the screen is shown to admins only, who open everything, and only they let it go on: that deletes records of
  anybody. Whoever builds can switch the automation off and on again, which is a yes to later runs and not to those that wait.
- **A step that an automation put off** (a path that runs some days after a save) goes on as the server, in the name of
  the person whose save started it. If that person is switched off meanwhile, it stops in the same way and is named in
  the same list: nothing goes on in the name of somebody who is not here.
- **Imports** and their undo run with the rights of the person who started them. Who the person is and what they may
  do is asked again before every batch (200 rows; an undo: 100), before each part of the copy for the undo, and when
  the work goes on after a restart: somebody who was switched off meanwhile, or whose role lost the right to import
  these records, gets no further row saved or taken back. The import then ends as "failed" with the reason; what is
  saved stays, and an admin, or the person once they may again, starts it again where it stopped.
- **Exports** hold only what the person sees. The export of all data and its schedule are an admin's. The right to
  export is asked for every object the file holds values of:
  - the object of the list or of the chosen records; for a report every object of its report type, for each block of
    a joined report, whether the report is saved or was changed on the screen (what would be written decides);
  - every object that a column, a group or a summary reaches through a lookup: the chosen columns, the columns of the
    list itself ("visible"), the columns of a report. The refusal names the records: "This export has columns of
    Account records, and your role doesn't include exporting those."
  - Not counted: the **name** of a linked record (`Account.Name`, `What.Name`, or the lookup column itself), because it
    goes with the row on every screen; and a filter, which shows no value. `Owner.Alias` is a field of the User
    record: a role that exports the lists as they come needs the right to export users.
  - The right is asked again when the file is fetched, for what the file was found to hold when it was made.
  - While the file is written, the person is asked for again every 1,000 rows (the export of all data: before every
    object): switched off or without the right for these records, the export ends as "failed" and its file is deleted.
- **Subscriptions** to reports and dashboards are worked out for each person with what they see at that moment. For a
  person who is switched off, or whose role has no reports any more, they end.
- **Reports and dashboards** always show the figures of the person who looks, whoever a dashboard is set to run as.
  Stored figures are kept per person and are worked out again when their role, team, apps or the sharing changes,
  or when a field is hidden from their role or shown to it again.
  Records that changed hands stay in stored figures until "Refresh".

### 1.6 Everybody's own

Each person has their own favorites, recent records, pinned lists, calendars, notices, labels, important marks,
settings, imports, exports and e-mails written down. An admin sees every import, export and e-mail written down.
Lists and e-mail templates that are there for everybody are made, changed and deleted only by people who may use the
App Builder; everybody keeps their own.

## 2. How it is held

### 2.1 One gate around the records service

`apps/sales/src/server/team/gate.ts` wraps the records service that every route, the import and export engine, the
report engine and the automation engine get (`core/core.ts`). Every method is named in the wrapper; the type makes a
method that is added later a compile error until it is decided there.

- **Reading** (`get`, `query`, `count`, `matching`, `search`, `readPaths`, `lookupFilter`): the wrapper puts the rule
  for "see" on the context (`ctx.rows`). The platform applies it to the object and to every object reached through a
  lookup, a child list or a roll-up.
- **Saving** (`create`, `update`, `saveMany`, `lock`): the wrapper puts the rule on `ctx.reach`. The save asks it of the
  record while the row is locked and of every record a lookup is pointed at; a record out of it is answered as one that
  is gone. The answer of a save is read again as the person sees it.
- **Editing and creating** are asked by the save hook `team-rights`, which runs first, in the lock, against the record
  as it was: the right to create, the rule for "edit", and the rules about owners. For objects that hang on others it
  asks again after the save against the record as it is.
- **Deleting** (`remove`, `removeMany`): the record must be in sight, and the hook asks the rule for "delete" after the
  delete inside the same transaction, which undoes it when the answer is no. The hook hears every delete of a person, so
  a list of records never goes the fast way round it.
- **What goes with a delete**: the tasks, events, notes and other records that hang on a record go to the recycle bin
  with it, also those of other people that the person could not delete by themselves. The window says how many of them
  the person sees before the button is pressed ("4 tasks and notes of other people go with it, and so does anything else
  that other people keep on it.", `GET /records/:object/:id/goes-along`), and names nothing of them but their kind; a
  link to a file is called a file. What the person can't see, such as a private note of a colleague, is not in the
  number. The sentence says the same of it whether there is any or not ("What other people keep on it goes with it."):
  it is said of every record on which something can hang, so it tells nothing of what is out of sight. An id that
  never was is 404, for an admin too.
- **Bringing back** (`undelete`), the **recycle bin** and erasing from it go by the rule for "delete". Beside that the
  bin of a person lists their own records that went with a record of somebody else, with who deleted it. They come back
  with that record, not alone.
- **History** is given only for a record in sight.
- Replacing a value on all records needs `builder`; emptying the bin and undoing a merge are not a person's.

Whose work it is:

- A request of a person, an import and the App Builder are a **person's** work and are held.
- Automations, jobs and migrations are the **server's own** work and are not held, with one exception: work that the
  gate was told to hold (`gate.asPerson`), which is how automations with screens run, and how every automation runs
  while somebody who is no admin tries it out in the App Builder. So a try can find fewer records than the real run.
- What the save itself reads and writes for a person (roll-ups, formulas, children) is its own work.
- A rule that somebody else put on the context, such as the one for an AI program that may only read made-up records,
  stays and is combined with the gate's.
- A person without rights on them (no role, switched off) is held to nothing at all.

### 2.2 One word on every route

`apps/sales/src/server/team/need.ts`. Every route says what it needs of the person; without the word the server does
not compile, and a route that comes from code the compiler did not see stops the start.

| Word | Who gets through |
|---|---|
| `in` | everybody who works here; the route gives only what is in the person's reach |
| `admin` | admins |
| `builder` | the right `builder` and the App Builder among the person's apps; every route under `/builder` |
| `reports` | the right `reports` |
| `import`, `export` | that right on at least one object; the route asks again for the object it works on |
| `object:<right>` | that right on the object named in the path. Without "see" the answer is the one for an object that is not there |

`mayUse(route, user)` answers the first question without the database. `allHeld` puts the check in front of every
route in `routes/index.ts`.

An AI program works as the person whose key it has, with their rights, and on top with the list of routes an AI may
use (`http/ai-routes.ts`). A route that is not on that list is refused: none of the routes under `/team` is on it. A
request with a key is that of an AI program whatever else it says, and a key beside a session is refused.

Its changes to designs go through `apps/app-builder/src/ai-guard.ts`, which compares the program before and after each
one. It refuses a change of `access` of a field that is there, an object without owners, and an object in an app that
opens it for somebody who can't open it now (`team/open-to.ts`). What it asks a person before it is done
(`core/ai-asks.ts`) is asked of the person whose key it has, and answered by nobody else; the count of changed records
(`core/ai-brake.ts`) is one for each person. `docs/API.md`, "Requests of an AI program", says what is asked.

### 2.3 Every route

"gate" means: the route reads and writes records only through the wrapped records service.

| Routes | Need | How it is held |
|---|---|---|
| `GET /session` | in | Rights, tabs and apps of the person only; an app that is off answers as one that is not there |
| `PUT /settings` | in | Own settings; the currency of the program only by an admin; a yes to an automation can't be written here |
| `PUT /time-zone` | in | The browser's own report changes nothing in a team; a chosen zone only by an admin |
| `GET /apps/own`, `GET /pages/...`, `GET /objects/:object/describe`, `/layout` | in, object:see | Only apps, tabs and objects that are open to the person; a page that is not in use (`preview`) needs `builder`. Who may not build gets no formula, no lookup to a closed object and no name of a closed field or related list, and no button that makes a record of a closed object. The body of a page is given as it was built: a rule for when a part shows can name a closed field, and so can the filter of a lookup |
| `GET /changes` | in | Admins: all. Who may build: all but designs that can be private. Everybody else: the objects, fields, apps and tabs that are open to them, by the same rule as `/ai/names` |
| `GET /ai/asks`, `POST /ai/asks` | in | Only what waits for the person's own yes; closed to an AI program |
| `POST /query`, `/query/groups`, `GET /recent`, `GET /search`, `/search/suggest` | in | gate; objects out of reach are unknown |
| `/records/:object...` | object:see, create, edit, delete | gate; per record `access.edit` and `access.delete` tell the screens what the person may do |
| `POST /records/:object/duplicates` | object:see | gate |
| `GET /records/:object/:id/history` | object:see | Only of a record in sight; a lookup value out of reach shows the fixed words |
| `GET /records/:object/:id/goes-along` | object:delete | Only for a record the person may delete; a number and the kinds of what they see, no names |
| `GET /recycle-bin`, `POST .../undelete` | in, object:delete | What the person could delete, and their own records that went with a record of somebody else |
| `/lookup/:object/:field...` | object:see | gate; the record's hidden values are used only to work out the filter and stay in the server; "new record" only with the right to create |
| `/lists/:object...` | object:see | gate; a list for everybody needs `builder` |
| `/intelligence/...` | object:see | gate; tasks and events are counted only where the person sees them |
| `/activities/:recordId`, `/feed/...`, `/following/...`, `/files...`, `/notes...`, `POST /emails` | in | The record first, as the person; then as below |
| Feed | in | Posting and commenting: whoever sees the record. Deleting a post: its writer or an admin |
| Files | in | Attaching: whoever may edit the record. Opening: whoever sees a record it is on. Deleting: its maker, or whoever may edit every record it is on |
| Notes | in | A note and its versions and pictures: whoever sees the note. Changing, restoring and putting on other records: whoever may edit it; links to records out of the person's sight stay as they are. Sharing it with single people (`PUT /notes/:id/shares`): only its writer |
| `/calendars...`, `/favorites`, `/notices...`, `/labels`, `PUT .../important` | in | Own rows; the records in them through the gate |
| `/campaigns/:id/members...`, `/actionable-lists/:id/members` | in | gate |
| `/leads/:id/convert`, `/leads/convert-settings` | in | gate, record by record |
| `GET, POST /actions/:name` | in | The record first, as the person; what the action starts runs as below |
| `POST /flows/:name/start`, `/flows/runs/...` | in | With the person's reach (`gate.asPerson`); trying a draft out needs `builder` |
| `GET, POST /flows/waiting` | admin | What waits for a yes before it deletes; the page asks only for an admin |
| `/email-templates...`, `GET /address-lists` | in | Own ones; one for everybody needs `builder` |
| `/reports...`, `/report-folders/...`, `/report-types/...`, `/dashboards...`, `/subscriptions...` | reports | The report engine gets the person's rule for every object; a dashboard always runs as who looks. A report type about an object that the role doesn't see (the object itself or one joined to it) is answered like one that never was, its reports are not in the list and don't run, and no field of such an object is offered through a lookup. The design of a report that uses a closed field is refused (403), and a dashboard shows in place of a report about something closed one sentence that names nothing. The filters of a dashboard are given as they were built, and can name a closed field |
| `/data/imports...`, `/data/import-fields/:object`, `/data/import-maps...` | import, object:import | The right on the object of the import; imports of other people are not there; saved mappings only of objects the person may import |
| `/data/exports...` | export | The right on every object the file holds values of (section 1.5, "Exports"). What the file holds is kept with the export and asked again when the file is fetched. Exports of other people are not there |
| `POST /data/exports/full`, `/data/export-schedule` | admin | |
| `GET /ai`, `GET /ai/plan` | in | |
| `GET /ai/names`, `GET /ai/names/:object` | in, object:see | The names an AI program begins with. Closed objects, apps that are off with their tabs, reports about closed objects, private lists of others and hidden columns are left out |
| `PUT /ai`, `PUT /ai/plan` | admin, builder | See 4, "AI switch and plan" |
| `/not-sent` | in | Own e-mails; an admin all |
| `/sample-data` | in, admin | Deleting: admin |
| `/team/roles`, `/team/sharing/:object`, `PUT /team/turns/:object` | admin | |
| `/team/people...` | admin | Among them the invitation and taking it back |
| `GET /team/turns/:object` | object:see | |
| `GET /team/people/:id/closed-to/:to` | admin | Counts only: what of one person's records another could not open, and which private events and notes they could then read |
| `POST /team/give`, `/team/give-in-turn` | in | As saves of the owner by the person; what they may not give is counted, never named |
| `GET /team/names` | in | Names of the people and who is below the asker; nothing else |
| `/team/backup...` | admin | |
| everything under `/builder` | builder | `POST /builder/flows/debug` with the person's reach (`gate.asPerson`); `access` of a field only by an admin (403) |

### 2.4 Places that read tables themselves

| Place | What it reads | How it is held |
|---|---|---|
| `records/views.ts`, `records/schemas.ts` | records and descriptions for the pages | gate; closed objects are unknown; a lookup without a readable name shows the fixed words |
| `records/timeline.ts`, `records/feed.ts`, `records/following.ts`, `records/emails.ts`, `notes/*`, `files/files.ts` | what hangs on a record | the record is opened as the person first; the rows themselves through the gate |
| `notes/notes.ts` (`shareNote`, `sharesOf`) | `crm_note_shares`: who a note is shared with | the note is opened as the person first; written only for its writer. The rule for Note reads the table itself (`team/rows.ts`) |
| `intelligence/activity.ts` | tasks and events per record | the person's rule for Task and Event is part of the statement |
| `records/recent.ts`, `routes/activity.ts`, `lists/prefs.ts`, `intelligence/important.ts`, `calendar/calendars.ts`, `core/notices.ts`, `core/own-settings.ts` | rows of one person | `user_id` of the asker |
| `core/not-sent.ts` | e-mails written down | `user_id` of the asker; an admin all |
| `routes/data.ts` | imports, exports, saved mappings | maker; an admin all |
| `subscriptions/*` | subscriptions | own rows; each is worked out as its person |
| `core/changes.ts` | which designs changed | `records/names-open.ts`: names of what is open to the person |
| `flows/email.ts` | whether somebody opted out of e-mail | on purpose for every lead and contact: it protects them from mail; the answer never says who |
| `campaigns/member-hook.ts`, `notes/save-hook.ts`, `data/object-traces.ts` | inside a save | the save's own work |
| `core/health.ts`, `core/sample.ts`, `core/busy.ts`, `data/report-folders.ts` | counts and designs | `builder` or `admin` routes, or designs only |
| `core/run-question.ts` | the records an automation deletes and changes | gate: those the person can open are named, the others only counted |
| `backup/*`, `data/full-tables.ts`, `files/erased.ts`, `jobs/*` | everything | the server's own work, or `admin` |
| `team/give.ts` (`giveAll`, `ownedBy`, `closedTo`) | every table with an owner | called by the part that keeps the people, in its transaction; `closedTo` only counts |
| platform `records/query/*`, `records/children.ts`, `records/recycle-bin.ts`, `records/save/*`, `records/remove-many.ts` | records | apply `ctx.rows` and `ctx.reach` |
| platform `reports/*` | records for reports | the rule from `rowsFor`, per object; `sees` for report types; stored figures per person and rights |
| platform `import-export/*` | records, and the rows of imports and exports | through the wrapped records service with the person's context |
| platform `automation/*` | records | as the server, or with the person's reach where the gate said so |
| platform `design-store/*`, `records/schema/*`, `records/replace.ts` | designs and whole tables | `builder` |

## 3. What is written into the team's log

Each line names who did it and when, and never a record: `role-changed` (which rights went and came),
`sharing-changed` (object, before, after), `turns-changed` (object, how many people), `records-given` (object, how many
to whom), `import` (object, rows, file name), `export` (what and of which objects, format).

## 4. Decisions, and what is not done

- **Another person's record in a list of deletes or saves** is refused row by row with the answer of an unknown id; a
  record that the person sees but may not change says so (403 in a single save).
- **The recycle bin** shows and brings back what the person could delete, not what they deleted themselves. A record
  that went with one of somebody else is shown to its owner too, and comes back only with that record.
- **History**: a person who sees a record sees its whole history, also values from a time when it belonged to
  somebody else.
- **Formulas and roll-ups** go by the rule of the person who looks, wherever they are shown: on the record, in a list,
  in a filter, a sort and a report. A sum or a count over the records that hang on a record takes only those the
  person sees, so two people can read different figures on the same account. A formula that reads through a lookup
  to a record out of reach is blank.
- **A dashboard keeps the figures it worked out last** until "Refresh" or its next run. After a record was given
  away, its former owner still reads the sum with it until then, and the new owner doesn't have it yet. The kept
  figures are each person's own, so they tell nobody more than that person knew when they were worked out.
- **Unique fields** say that a value is taken, also by a record out of reach. Nothing else of that record is told.
- **Opted out of e-mail** is checked against every lead and contact (see 2.4).
- **Field access by role** (hidden and read-only fields) is the platform's, as before; a lookup that is hidden leads
  nowhere by any path, filter or sort. A save that names a hidden field is refused with the words for a field that
  is not there. A report or a list with such a column says that the field is not for the person. The filter of a
  lookup is the designer's rule and compares with every field of the record, also a hidden one: which choices fit
  can depend on it, its value is never sent.
- **A hidden field in an automation that a person clicks through** (with screens, from a button, tried out by a
  builder who is no admin, or going on after a wait) is blank: the run holds no value of it, so no text, no copy in a
  variable and no formula can show it (`RunContext.forPerson`, set by `gate.asPerson`). A step that filters or sorts
  by such a field ends the run with the words for a field that is not there, and a condition over it goes by the
  blank. Because the run holds only that blank, a step that changes a record leaves a hidden field of it as it is
  when the value comes from the run (a screen, a variable, a formula, a record it holds); the field is not emptied.
  A value that the automation names itself (a fixed text, number, date or tick) is saved, and a new record is filled
  as the automation says. A field that is only read-only for the person is not held by this: an automation may still
  fill a field that its person can't change on the page. Automations that a save sets off are the server's own work
  and read every field, also inside such a run.
- **Private events and private notes** (1.2) are kept from colleagues and from the managers above, not from an admin:
  an admin reads every record, gives the records of somebody who left to another person, and the export of all data
  holds them (table `NoteShare` too). The help text of the box says so. Another person's private event is not drawn
  in a calendar at all, also not as a time that is taken. A task has no such box. On the pages the box of a note is
  in the Notes tab, where its writer also shares it ("Share"), and in the window of a note on a record; the box of an
  event is on its layout.
- **Converting a lead** saves record by record with the person's rights. If the new owner's records would be out of the
  converter's sight under "private", the conversion is refused as a whole. An account, a contact or an opportunity that
  is there already is taken only by somebody who may change it (403 otherwise; one out of reach is not there).
- **What is on the lead goes by the lead.** Its notes, files, tasks, events and kept e-mails go only to a new record
  whose object is read by no more people than leads are (the sharing of the two objects is compared). With the
  sharing a team starts with that is the opportunity alone: accounts and contacts are read by everybody, leads and
  opportunities are private. Converted without an opportunity they stay on the converted lead, where its owner and the
  managers above still open them. The window says this before the button is pressed and offers the box "Show the
  notes, files, tasks and e-mails of this lead to everybody who sees the account" (`showToAll` in the request); with
  it they go to the contact and to the opportunity or account, as they do where one person works alone. The rule is
  the same for an admin. Campaign memberships always move to the contact: the campaign needs them.
- A role that is closed to opportunities converts a lead without one; the window has no part for it.
- **Lists of a person's own** and reports of a person's own stay theirs. A list or report for everybody shows each
  person only what they see.
- **Saved mappings of imports** are shared by everybody who may import the object.
- **AI switch and plan**: where the switch and the plan of the AI connection are kept once for the whole program, only
  an admin changes the switch and only somebody with `builder` the plan. Where the part that signs people in keeps
  them per person, both become the person's own (`in`).
- **Work that waits for somebody who is gone** stops and is not handed to the person who got their records. It is
  named in the list of failed automations, with the record it was about.
- **Screens that show an id**: where a record out of reach is named by the person's own input, the id they sent is
  shown back to them.
- **An AI program with the key of somebody who builds** reaches what that person reaches through what they build, also a
  hidden value through a formula. It can also change who sees a report folder: the figures in it stay those of whoever looks.
- **A name that is free again**: when an object is erased, its sharing, its turns and what the roles say about it go too;
  when an app is erased, nobody has it any more; an app with a new API name stays with the people who have it.
- **Calendars that go by a field** stop deleting it only for the person whose calendars they are. Those of others are not
  named; their calendar says that the field is gone.
- **Not done**: no rule per field and role beyond what the platform had; no sharing of single records with named
  people, but for a note; no private tasks.

## 5. Where the tests are

`apps/sales/test/team-access/`: `rules.test.ts` (the rules without a database), `records.test.ts` (reach, the answer
for hidden records, owners, lists of saves and deletes), `leaks.test.ts` (every other way a record could come out),
`team-routes.test.ts` (roles, sharing, giving, turns, names, apps), `work.test.ts` (automations with screens, waiting
automations, subscriptions, e-mails written down), `imports.test.ts` (a file of rows as a manager: a record of
another team is matched by nothing, each import is its person's own), `asked-first.test.ts` (questions before a deletion,
the bell, what an AI program with a key can't change), `names.test.ts` (what ends with the name of an object or an app),
`closed-names.test.ts` (no route gives the name of something closed), `report-types.test.ts`, `weekly-export.test.ts`
(only an admin switches it, by whatever route), `ai-reads.test.ts` (an AI program gets an encrypted value as its person sees it). Platform: `test/records/remove-many.test.ts`,
`test/records/bin-access.test.ts`, `test/automation/runs.test.ts`. The world of these tests makes one admin, two
managers, four reps and one person who is switched off directly in the database.

`apps/sales/test/team/` tries every route: `routes.ts` says for each one who may ask it and what with, and a route that is
not in it fails `table.test.ts`. The people there come in by the real invitation and sign-in, and each has something of
every kind with words of their own in it; any answer with the word of somebody else is a fault, whatever was asked.
`walk.test.ts` asks as each person, `door.test.ts` as somebody outside, `ai.test.ts` with an AI key and through the tools,
`work.test.ts` and `changes.test.ts` look at people at work and at rights that change in the middle, `fields.test.ts` at
hidden fields, `reach.test.ts` at things on two records, `solo.test.ts` at a program of one person and a team that is
turned off.
