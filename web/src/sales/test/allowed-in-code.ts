/** What may stay in the code of Sales although it looks like something to edit, by reason. fixed-in-code.test.ts reads it. */
export const ALLOWED: readonly { readonly why: string; readonly files: Readonly<Record<string, readonly string[]>> }[] = [
  {
    why: 'A task is open or completed. The program sets and reads these two statuses; any others can be added.',
    files: {
      'web/src/sales/components/activities.tsx': ['Completed', 'Not Started'],
      'web/src/sales/components/highlights.tsx': ['Completed'],
      'web/src/sales/record/actions.tsx': ['Not Started', 'Completed'],
      'apps/sales/src/server/records/convert.ts': ['Not Started', 'Normal'],
      'apps/sales/src/server/records/defaults.ts': ['Completed'],
      'packages/platform/src/records/save/standard.ts': ['Completed'],
    },
  },
  {
    why: 'What the program reads to do its work, not what a screen shows: which of these fields show, and in which order, is in the component, the layout or the list settings.',
    files: {
      'apps/sales/src/server/calendar/items.ts': ['StartDateTime', 'EndDateTime', 'IsAllDayEvent', 'WhoId', 'WhatId', 'Location'],
      'apps/sales/src/server/data/full-tables.ts': ['Name', 'ContentType', 'ContentSize'],
      'apps/sales/src/server/files/files.ts': ['ContentDocumentId', 'PathOnClient', 'ContentSize', 'ContentType', 'StorageKey'],
      'apps/sales/src/server/intelligence/view.ts': ['Name', 'Email', 'Phone', 'OwnerId'],
      'apps/sales/src/server/notes/notes.ts': ['Title', 'Body', 'OwnerId', 'ParentId'],
      'apps/sales/src/server/records/emails.ts': ['FirstName', 'LastName', 'Title', 'Email', 'Phone'],
      'apps/sales/src/server/team/people.ts': ['FirstName', 'LastName', 'Email', 'Title', 'Phone'],
      'apps/sales/src/server/records/keep-email.ts': ['Completed', 'Normal', 'Not Sent'],
      'apps/sales/src/server/records/feed.ts': ['ParentId', 'Type', 'Body', 'PollPost', 'TextPost'],
      'apps/sales/src/server/records/timeline.ts': ['Status', 'Priority', 'Type', 'TaskSubtype', 'IsClosed', 'ActivityDate', 'CompletedDateTime', 'Description', 'OwnerId', 'WhoId', 'WhatId', 'CallType', 'StartDateTime', 'EndDateTime', 'IsAllDayEvent', 'Location', 'FromAddress', 'ToAddress', 'CcAddress', 'MessageDate', 'TextBody', 'HtmlBody', 'ActivityId', 'RelatedToId', 'Email'],
      'web/src/sales/components/home.tsx': ['EndDateTime', 'StartDateTime', 'IsAllDayEvent', 'Completed', 'WhoId', 'WhatId'],
      'web/src/sales/sales/events.ts': ['OwnerId', 'EndDateTime', 'StartDateTime', 'IsAllDayEvent', 'WhoId', 'WhatId'],
      'web/src/sales/components/notes.tsx': ['Title', 'Body', 'OwnerId'],
      'web/src/sales/convert/ConvertWindow.tsx': ['FirstName', 'LastName', 'Email', 'Phone'],
      'web/src/sales/sales/tasks.ts': ['ActivityDate', 'WhoId', 'WhatId', 'IsClosed', 'OwnerId'],
      'web/src/sales/composers/ActivityForm.tsx': ['Name', 'FirstName', 'LastName'],
    },
  },
  {
    why: 'The inputs of an action that a flow in the App Builder calls.',
    files: {
      'apps/sales/src/server/flows/core-actions.ts': ['ActivityDate', 'Status', 'Priority', 'Description', 'StartDateTime', 'EndDateTime', 'Location', 'Due Date', 'WhoId', 'WhatId', 'OwnerId', 'TextPost'],
    },
  },
  {
    why: "The usual columns of the program's own related lists. A list on a page layout has its own under \"Related List Properties\".",
    files: {
      'apps/sales/src/server/pages/related.ts': ['WhoId', 'WhatId', 'ActivityDate', 'Status', 'OwnerId', 'EventId', 'RelationId', 'OpportunityId', 'ContactId', 'Role', 'IsPrimary', 'Accepted', 'Declined'],
      'web/src/sales/components/related.tsx': ['OpportunityId', 'ContactId', 'Role', 'IsPrimary', 'WhoId', 'WhatId', 'ActivityDate', 'Status', 'OwnerId'],
    },
  },
  {
    why: 'How a name and an address are put together from their parts.',
    files: {
      'packages/platform/src/automation/screen-inputs.ts': ['Street', 'City', 'Country'],
      'packages/platform/src/records/model-build.ts': ['Street', 'City', 'State', 'PostalCode', 'Country'],
      'packages/platform/src/records/query/select.ts': ['Street', 'City', 'State', 'PostalCode', 'Country'],
      'packages/platform/src/records/values.ts': ['Street', 'City', 'State', 'PostalCode', 'Country'],
      'packages/platform/src/reports/dashboard.ts': ['Name', 'FirstName', 'LastName'],
      'web/src/sales/fields/draft.ts': ['Salutation', 'FirstName', 'LastName', 'Street', 'City', 'State', 'PostalCode', 'Country'],
      'apps/sales/src/server/records/quick-actions.ts': ['Name', 'FirstName', 'LastName', 'Salutation'],
    },
  },
  {
    why: 'Fields that an import fills in only when a person asks for them: working notes and choices of a person.',
    files: {
      'packages/platform/src/import-export/imports/fields.ts': ['Status', 'Description', 'HasOptedOutOfEmail'],
    },
  },
  {
    why: 'The value the box "Responded" of a campaign falls back to when no value of the campaign has that box.',
    files: {
      'apps/sales/src/server/campaigns/member-hook.ts': ['Responded'],
    },
  },
  {
    why: 'Tables of the program itself, without a field behind their columns: the change history, the recycle bin, e-mail templates, subscriptions, and the last activity of the Intelligence View.',
    files: {
      'web/src/sales/components/history.tsx': ['Date', 'Field', 'User', 'Original Value', 'New Value'],
      'web/src/sales/components/misc.tsx': ['Subscription', 'Status'],
      'web/src/sales/composers/Templates.tsx': ['Name', 'Subject', 'Folder'],
      'web/src/sales/shell/RecycleBinPage.tsx': ['Name', 'Company', 'Type', 'Deleted By', 'Deleted Date'],
      'web/src/sales/intelligence/ViewTable.tsx': ['Name', 'Last Activity'],
    },
  },
  {
    why: 'What the App Builder itself shows: the name of a part that uses a design.',
    files: {
      'packages/platform/src/design-store/references.ts': ['Intelligence View'],
    },
  },
  {
    why: "Words of the program's own windows and lists that are not a field of a record: what an e-mail or an event is linked to, the sender in a merge field, and one choice of a filter.",
    files: {
      'apps/sales/src/server/lists/list-query.ts': ['All-Day Event', 'Assigned To'],
      'web/src/sales/actionable-lists/AddToListWindow.tsx': ['Name', 'MemberCount', 'ObjectName', 'Actionable List'],
      'web/src/sales/calendar/EventCard.tsx': ['Related To'],
      'web/src/sales/composers/EmailForm.tsx': ['Related To'],
      'web/src/sales/composers/EmailParts.tsx': ['Related To'],
      'web/src/sales/composers/merge.ts': ['Name', 'FirstName', 'Email', 'First Name'],
    },
  },
  {
    why: 'Who reaches a record in a team goes by the record it hangs on or is about. Which fields say that is a rule of the program: a design that changed it would open records.',
    files: {
      'apps/sales/src/server/team/rows.ts': ['CampaignId', 'LeadId', 'ContactId', 'WhoId', 'WhatId', 'ParentId'],
    },
  },
  {
    why: 'The words of the person themself, which their password must not be made of. Which fields hold them is a rule of the sign-in: a design that changed it would let easy passwords in.',
    files: {
      'apps/sales/src/server/team/sign-in.ts': ['Email', 'Username', 'Alias'],
      'apps/sales/src/server/team/state-on-off.ts': ['Email', 'Username', 'Alias', 'FirstName', 'LastName'],
    },
  },
];
