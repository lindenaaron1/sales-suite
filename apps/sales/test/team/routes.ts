import { proofOf } from './door.js';
import type { Kind } from './people.js';
import type { Target, TeamWorld } from './world.js';

/**
 * Who may call a route at all. `in`: everybody who is signed in. The others are rights, held by the roles named in
 * `HOLDERS`. Without the right there is a refusal (403 or 404) and nothing else.
 */
export type Need = 'in' | 'builder' | 'admin' | 'import' | 'export' | 'reports';
export const HOLDERS: Readonly<Record<Need, readonly ('Admin' | 'Manager' | 'Rep')[]>> = {
  in: ['Admin', 'Manager', 'Rep'], reports: ['Admin', 'Manager', 'Rep'], import: ['Admin', 'Manager'], export: ['Admin', 'Manager'], builder: ['Admin'], admin: ['Admin'],
};

export interface Ask {
  /** Below `/api/crm`, with everything filled in. */
  readonly path: string;
  readonly body?: unknown;
  /** Sent as a file. */
  readonly file?: { readonly name: string; readonly content: string; readonly fields?: Readonly<Record<string, string>>; readonly type?: string };
}

/** A request that names something of somebody. Whoever that is closed to gets, word for word, what they get for something that never was. */
export interface Closed extends Ask {
  /** What the named thing is; without it a private record. */
  readonly kind?: Kind;
  /** The answer is 404, unless this says otherwise: a list, a filter or a search with something closed in it is answered as if it were not there. */
  readonly status?: number;
}

export interface Row {
  readonly route: `${'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'} /${string}`;
  readonly need: Need;
  /** Asked by everybody with nothing of others in it; `me` is what belongs to who asks. Those with the right get 200, unless `fits` says what else may come. */
  readonly plain?: (me: Target, world: TeamWorld) => readonly Ask[];
  readonly fits?: readonly number[];
  /** Asked by everybody about each person whose things are closed to them. */
  readonly closed?: (theirs: Target, me: Target, world: TeamWorld) => readonly Closed[];
  /** Asked about records that everybody reads and only some change: refused with 403 or 404. */
  readonly locked?: (theirs: Target, me: Target) => readonly Ask[];
  /** The closed requests get an answer when a person asks them about their own things: 200, with their own word in it. Off for those that change something. */
  readonly own?: false;
  /** It waits, or stops something, so it is asked in a test of its own. */
  readonly apart?: string;
}

/** Objects with private records, by the name of an id. */
const RECORDS = [['Lead', 'lead'], ['Opportunity', 'opportunity'], ['Campaign', 'campaign'], ['Task', 'task'], ['Event', 'event'], ['Note', 'note'], ['EmailMessage', 'email'], ['Boat__c', 'boat'], ['Plank__c', 'plank'], ['ActionableList', 'list'], ['CampaignMember', 'member'], ['ContentDocument', 'document'], ['FeedItem', 'post'], ['FeedComment', 'comment']] as const;
/** Those that a plain save may change. */
const SAVED = [['Lead', 'lead', 'Description'], ['Opportunity', 'opportunity', 'Description'], ['Campaign', 'campaign', 'Description'], ['Task', 'task', 'Description'], ['Event', 'event', 'Description'], ['Note', 'note', 'Title'], ['Boat__c', 'boat', 'Name'], ['Plank__c', 'plank', 'Name']] as const;
const SHARED = [['Account', 'account'], ['Contact', 'contact']] as const;
/** What can be looked at as a record with a page of its own. */
const PAGES = RECORDS.slice(0, 5);

const nameOf = (object: string): string => ({ Lead: 'LastName', Contact: 'LastName', Task: 'Subject', Event: 'Subject', Note: 'Title', EmailMessage: 'Subject', ContentDocument: 'Title', FeedItem: 'Body', FeedComment: 'CommentBody', CampaignMember: 'Status' })[object] ?? 'Name';
const OBJECTS = [...RECORDS.map(([object]) => object), ...SHARED.map(([object]) => object)] as const;
const LISTED = ['Lead', 'Account', 'Contact', 'Opportunity', 'Campaign', 'Task', 'Boat__c'] as const;
const mapping = [{ column: 'Last Name', field: 'LastName' }, { column: 'Company', field: 'Company' }];
const equals = (field: string, value: string) => ({ field, operator: 'equals', value });
const contains = (field: string, value: string) => ({ field, operator: 'contains', value });
const q = encodeURIComponent;
const NOON = { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true };
const FAR = { from: '2026-12-10', to: '2027-01-10' };
/** A design that is nowhere: enough to see who gets past the door. */
const NO_DESIGN = 'text/Not_There';

/** Every route of `allRoutes`, with what each person must get. The test beside this file fails for a route that is not here. */
export const ROUTES: readonly Row[] = [
  // ------------------------------------------------ the start of the pages
  { route: 'GET /session', need: 'in', plain: () => [{ path: '/session' }, { path: '/session?app=Sales' }] },
  { route: 'PUT /settings', need: 'in', plain: () => [{ path: '/settings', body: { key: 'another-setting', value: 1 } }] },
  { route: 'GET /notices', need: 'in', plain: () => [{ path: '/notices' }] },
  { route: 'POST /notices/read', need: 'in', plain: () => [{ path: '/notices/read', body: { upTo: 999_999 } }] },
  { route: 'GET /objects/:object/describe', need: 'in', plain: () => LISTED.slice(0, 6).map((o) => ({ path: `/objects/${o}/describe` })) },
  { route: 'GET /objects/:object/layout', need: 'in', plain: () => LISTED.slice(0, 6).map((o) => ({ path: `/objects/${o}/layout` })) },
  { route: 'GET /address-lists', need: 'in', plain: () => [{ path: '/address-lists' }] },
  { route: 'GET /pages/home', need: 'in', plain: () => [{ path: '/pages/home' }] },
  { route: 'GET /pages/app/:pageName', need: 'in', plain: () => [{ path: '/pages/app/Not_There' }], fits: [404] },
  {
    route: 'GET /pages/record/:object/:id', need: 'in',
    closed: ({ ids }) => [...PAGES.map(([object, id]) => ({ path: `/pages/record/${object}/${ids[id]}` })), { path: `/pages/record/Boat__c/${ids.boat}?app=Harbor` }, { path: `/pages/record/Lead/${ids.lead}?preview=Lead_Record_Page`, status: 0 }],
    own: false, plain: ({ ids }) => [...PAGES.map(([object, id]) => ({ path: `/pages/record/${object}/${ids[id]}` })), { path: `/pages/record/Account/${ids.account}` }],
  },
  { route: 'GET /apps/own', need: 'in', plain: () => [{ path: '/apps/own' }] },
  { route: 'GET /changes', need: 'in', plain: () => [{ path: '/changes' }] },
  { route: 'GET /sample-data', need: 'in', plain: () => [{ path: '/sample-data' }], fits: [200, 403] },
  { route: 'DELETE /sample-data', need: 'in', plain: () => [{ path: '/sample-data' }], fits: [200, 403, 404] },
  { route: 'GET /not-sent', need: 'in', plain: ({ ids }) => [{ path: '/not-sent' }, { path: `/not-sent?record=${ids.lead}` }, { path: '/not-sent?before=9999999' }], closed: ({ ids }) => [{ path: `/not-sent?record=${ids.lead}`, status: 200 }] },
  { route: 'DELETE /not-sent', need: 'in', plain: () => [{ path: '/not-sent' }], fits: [200, 403] },
  // Every page says by itself which zone its browser has; to choose one is an admin's business, and has a test of its own.
  { route: 'PUT /time-zone', need: 'in', plain: () => [{ path: '/time-zone', body: { timeZone: 'America/Chicago', chosen: false } }] },
  { route: 'GET /ai', need: 'in', plain: () => [{ path: '/ai' }] },
  { route: 'PUT /ai', need: 'in', plain: () => [{ path: '/ai', body: { mode: 'records' } }] },
  { route: 'GET /ai/asks', need: 'in', plain: () => [{ path: '/ai/asks' }] },
  { route: 'POST /ai/asks', need: 'in', plain: () => [{ path: '/ai/asks', body: { id: 1, yes: true } }] },
  { route: 'GET /ai/names', need: 'in', plain: () => [{ path: '/ai/names' }] },
  { route: 'GET /ai/names/:object', need: 'in', plain: () => LISTED.filter((object) => object !== 'Boat__c').map((object) => ({ path: `/ai/names/${object}` })) },
  { route: 'GET /ai/plan', need: 'in', plain: () => [{ path: '/ai/plan' }] },
  { route: 'PUT /ai/plan', need: 'in', plain: () => [{ path: '/ai/plan', body: { text: 'Another plan' } }] },

  // ------------------------------------------------ records
  {
    route: 'POST /query', need: 'in', own: false,
    plain: () => [
      ...OBJECTS.filter((o) => o !== 'Boat__c' && o !== 'Plank__c').flatMap((object) => [
        { path: '/query', body: { object, fields: ['Id', nameOf(object), 'CreatedBy.Name'], limit: 2000, withTotal: true } }, { path: '/query', body: { object, fields: ['Id'], limit: 2000, withTotal: true } },
      ]),
      { path: '/query', body: { object: 'Lead', fields: ['LastName', 'Company', 'Email', 'Description'], search: 'secret', withTotal: true } }, { path: '/query', body: { object: 'Lead', fields: ['LastName'], scope: 'mine', withTotal: true } },
      { path: '/query', body: { object: 'Lead', fields: ['LastName'], sort: [{ field: 'Company', direction: 'desc' }], limit: 1, offset: 1 } },
      { path: '/query', body: { object: 'Task', fields: ['Subject', 'WhoId', 'Who.Name', 'OwnerId', 'Owner.Name'], sort: [{ field: 'Who.Name', direction: 'asc' }], limit: 2000 } },
      { path: '/query', body: { object: 'Opportunity', fields: ['Name', 'Amount', 'CampaignId', 'Campaign.Name', 'Account.Name', 'Account.All_Money__c'], sort: [{ field: 'Campaign.Name', direction: 'asc' }], limit: 2000 } },
      { path: '/query', body: { object: 'Account', fields: ['Name', 'All_Money__c'], sort: [{ field: 'All_Money__c', direction: 'desc' }], limit: 2000 } },
    ],
    closed: ({ ids, bait, mail, amount }) => [
      { path: '/query', body: { object: 'Lead', fields: ['Id'], filters: [equals('Id', ids.lead)], withTotal: true }, status: 200 }, { path: '/query', body: { object: 'Lead', fields: ['Id'], filters: [contains('Company', bait)], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'Lead', fields: ['Id'], filters: [equals('Email', mail)], withTotal: true }, status: 200 }, { path: '/query', body: { object: 'Lead', fields: ['Id'], search: bait, withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'Lead', fields: ['Id'], search: bait, searchColumns: ['Company'], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'Opportunity', fields: ['Id'], filters: [equals('Amount', String(amount))], withTotal: true }, status: 200 }, { path: '/query', body: { object: 'Opportunity', fields: ['Id'], filters: [contains('Campaign.Name', bait)], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'Account', fields: ['Id'], filters: [equals('All_Money__c', String(amount))], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'Task', fields: ['Id'], filters: [contains('Who.Name', bait)], withTotal: true }, status: 200 }, { path: '/query', body: { object: 'CampaignMember', fields: ['Id'], filters: [equals('CampaignId', ids.campaign)], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'ContentDocumentLink', fields: ['ContentDocumentId', 'LinkedEntityId'], filters: [equals('LinkedEntityId', ids.lead)], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'ContentVersion', fields: ['Title', 'PathOnClient'], filters: [equals('ContentDocumentId', ids.document)], withTotal: true }, status: 200 },
      { path: '/query', body: { object: 'FeedItem', fields: ['Body'], filters: [equals('ParentId', ids.lead)], withTotal: true }, status: 200 },
    ],
  },
  {
    route: 'POST /query/groups', need: 'in', own: false,
    plain: () => [
      { path: '/query/groups', body: { object: 'Lead', groupBy: 'Status' } }, { path: '/query/groups', body: { object: 'Lead', groupBy: 'Company' } }, { path: '/query/groups', body: { object: 'Lead', groupBy: 'OwnerId' } },
      { path: '/query/groups', body: { object: 'Opportunity', groupBy: 'StageName', sumOf: 'Amount' } }, { path: '/query/groups', body: { object: 'Opportunity', groupBy: 'CampaignId', sumOf: 'Amount' } }, { path: '/query/groups', body: { object: 'Account', groupBy: 'Name', sumOf: 'All_Money__c' } },
    ],
    closed: ({ bait }) => [
      { path: '/query/groups', body: { object: 'Lead', groupBy: 'Status', filters: [contains('Company', bait)] }, status: 200 }, { path: '/query/groups', body: { object: 'Opportunity', groupBy: 'StageName', sumOf: 'Amount', filters: [contains('Campaign.Name', bait)] }, status: 200 },
    ],
  },
  {
    route: 'POST /records/:object', need: 'in', own: false,
    plain: () => [{ path: '/records/Task', body: { values: { Subject: 'A plain task' } } }, { path: '/records/Lead', body: { values: { LastName: 'Plain', Company: 'Plain Company' }, allowDuplicate: true } }],
    // Hung on something closed. The value that is taken already is refused for the ghost's too, without a word about whose it is, so that one is asked in the test of guesses.
    closed: ({ ids }) => [
      { path: '/records/Task', body: { values: { Subject: 'Hung on', WhoId: ids.lead } } }, { path: '/records/Task', body: { values: { Subject: 'Hung on', WhatId: ids.opportunity } } }, { path: '/records/Event', body: { values: { Subject: 'Hung on', WhoId: ids.lead, StartDateTime: '2026-12-22T15:00:00.000Z', EndDateTime: '2026-12-22T16:00:00.000Z' } } },
      { path: '/records/Note', body: { values: { Title: 'Hung on', ParentId: ids.lead } } }, { path: '/records/Plank__c', body: { values: { Name: 'Hung on', Boat__c: ids.boat } } }, { path: '/records/CampaignMember', body: { values: { CampaignId: ids.campaign, LeadId: ids.lead } } },
      { path: '/records/Opportunity', body: { values: { Name: 'Hung on', StageName: 'Qualification', CloseDate: '2026-12-30', CampaignId: ids.campaign } } },
    ].map((ask) => ({ ...ask, status: 400 })),
  },
  {
    route: 'PATCH /records/:object', need: 'in', own: false,
    closed: ({ ids }) => SAVED.map(([object, id, field]) => ({ path: `/records/${object}`, body: { updates: [{ id: ids[id], values: { [field]: 'Changed by somebody else' } }] }, status: 200 })),
  },
  {
    route: 'GET /records/:object/new-defaults', need: 'in', own: false,
    plain: ({ ids }) => [{ path: '/records/Task/new-defaults' }, { path: `/records/Task/new-defaults?parent=${ids.lead}` }, { path: `/records/Opportunity/new-defaults?parent=${ids.account}` }],
    closed: ({ ids }) => [`Task/new-defaults?parent=${ids.lead}`, `Plank__c/new-defaults?parent=${ids.boat}`, `Task/new-defaults?parent=${ids.lead}&action=Task.NewTask`].map((path) => ({ path: `/records/${path}`, status: 200 })),
  },
  {
    route: 'POST /records/:object/duplicates', need: 'in', own: false,
    plain: () => [{ path: '/records/Lead/duplicates', body: { LastName: 'Nobody Known', Company: 'Not There' } }],
    closed: ({ mail, bait }) => [{ path: '/records/Lead/duplicates', body: { LastName: 'Any', Company: 'Any', Email: mail }, status: 200 }, { path: '/records/Contact/duplicates', body: { LastName: 'Any', Email: mail }, status: 200 }, { path: '/records/Lead/duplicates', body: { LastName: 'Any', Company: bait }, status: 200 }],
  },
  {
    route: 'GET /records/:object/:id', need: 'in',
    plain: ({ ids }) => [{ path: `/records/Account/${ids.account}` }, { path: `/records/Contact/${ids.contact}?fields=LastName,Account.Name,Account.All_Money__c` }, { path: `/records/Opportunity/${ids.opportunity}?fields=Name,CampaignId,Campaign.Name,Account.Name` }, { path: `/records/Task/${ids.cross}?fields=Subject,WhoId,Who.Name` }],
    closed: ({ ids }) => RECORDS.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}?fields=${nameOf(object)}` })), own: false,
  },
  {
    route: 'PATCH /records/:object/:id', need: 'in', own: false,
    closed: ({ ids }) => [
      ...SAVED.map(([object, id, field]) => ({ path: `/records/${object}/${ids[id]}`, body: { values: { [field]: 'Changed by somebody else' } } })), { path: `/records/Lead/${ids.lead}`, body: { values: { OwnerId: ids.lead }, lastModified: '2026-12-21T17:00:00.000Z' } },
    ],
    locked: ({ ids }) => SHARED.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}`, body: { values: { Description: 'Changed by somebody else' } } })),
  },
  {
    route: 'DELETE /records/:object/:id', need: 'in', own: false,
    closed: ({ ids }) => [...SAVED.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}` })), { path: `/records/EmailMessage/${ids.email}` }, { path: `/records/CampaignMember/${ids.member}` }],
    locked: ({ ids }) => SHARED.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}` })),
  },
  {
    route: 'GET /records/:object/:id/goes-along', need: 'in', own: false,
    plain: ({ ids }) => [{ path: `/records/Lead/${ids.lead}/goes-along` }],
    closed: ({ ids }) => PAGES.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}/goes-along` })),
    locked: ({ ids }) => SHARED.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}/goes-along` })),
  },
  { route: 'POST /records/:object/:id/undelete', need: 'in', own: false, closed: ({ ids }) => [{ path: `/records/Lead/${ids.deleted}/undelete`, body: {}, status: 400 }, { path: `/records/Lead/${ids.lead}/undelete`, body: {}, status: 400 }] },
  { route: 'POST /records/:object/:id/clone-defaults', need: 'in', closed: ({ ids }) => (['Lead', 'Opportunity', 'Campaign', 'Task'] as const).map((object) => ({ path: `/records/${object}/${ids[object.toLowerCase() as 'lead']}/clone-defaults`, body: {} })) },
  { route: 'GET /records/:object/:id/history', need: 'in', own: false, plain: ({ ids }) => [{ path: `/records/Lead/${ids.lead}/history` }, { path: `/records/Opportunity/${ids.opportunity}/history` }], closed: ({ ids }) => PAGES.map(([object, id]) => ({ path: `/records/${object}/${ids[id]}/history` })) },
  { route: 'GET /recycle-bin', need: 'in', plain: () => [{ path: '/recycle-bin' }, { path: '/recycle-bin?show=1' }, { path: '/recycle-bin?search=secret' }], closed: ({ who }) => [{ path: `/recycle-bin?search=${who}`, status: 200 }], own: false },
  { route: 'GET /recent', need: 'in', plain: () => [{ path: '/recent' }, { path: '/recent?object=Lead,Opportunity,Account' }] },
  { route: 'PUT /labels', need: 'in', own: false, closed: ({ ids }, me) => [{ path: '/labels', body: { recordIds: [ids.task], labelIds: [], newLabels: ['Stuck on'], replace: false } }, { path: '/labels', body: { recordIds: [me.ids.task, ids.task], labelIds: [], newLabels: ['Stuck on'], replace: true } }] },
  { route: 'GET /actions/:name', need: 'in', plain: () => [{ path: '/actions/Contact.NewContact' }], fits: [200, 404] },
  {
    route: 'POST /actions/:name', need: 'in', own: false,
    closed: ({ ids }) => [{ path: '/actions/Task.EditDescription', body: { recordId: ids.task, values: { Description: 'Changed by somebody else' } } }, { path: '/actions/Task.UpdateStatus', body: { recordId: ids.task, values: { Status: 'Completed' } } }, { path: '/actions/Task.LogACall', body: { recordId: ids.lead, values: { Subject: 'Hung on' } } }],
  },
  { route: 'GET /leads/convert-settings', need: 'in', plain: () => [{ path: '/leads/convert-settings' }] },
  {
    route: 'POST /leads/:id/convert', need: 'in', own: false,
    closed: ({ ids }, me) => [
      { path: `/leads/${ids.lead}/convert`, body: { account: { create: { Name: 'Taken over' } }, contact: { create: { LastName: 'Taken over' } } } },
      { path: `/leads/${me.ids.spare}/convert`, body: { account: { id: me.ids.account }, contact: { id: me.ids.contact }, opportunity: { id: ids.opportunity } } },
    ],
  },
  {
    route: 'GET /lookup/:object/:field', need: 'in', own: false, plain: () => [{ path: '/lookup/Task/WhoId' }, { path: '/lookup/Opportunity/CampaignId?q=se' }, { path: '/lookup/Lead/OwnerId?q=' }],
    closed: ({ bait }) => [{ path: `/lookup/Task/WhoId?q=${bait}`, status: 200 }, { path: `/lookup/Opportunity/CampaignId?q=${bait}`, status: 200 }, { path: `/lookup/Task/WhatId?q=${bait}`, status: 200 }],
  },
  { route: 'POST /lookup/:object/:field', need: 'in', own: false, plain: () => [{ path: '/lookup/Task/WhoId', body: { q: 'secret' } }], closed: ({ bait, ids }) => [{ path: '/lookup/CampaignMember/LeadId', body: { q: bait }, status: 200 }, { path: '/lookup/Task/WhoId', body: { q: '', recordId: ids.task, values: {} }, status: 200 }] },
  { route: 'POST /lookup/:object/:field/all', need: 'in', own: false, plain: () => [{ path: '/lookup/Task/WhoId/all', body: { q: 'secret' } }, { path: '/lookup/Task/WhoId/all', body: { q: '' } }], closed: ({ bait }) => [{ path: '/lookup/Task/WhatId/all', body: { q: bait }, status: 200 }] },
  { route: 'GET /search', need: 'in', own: false, plain: () => [{ path: '/search?q=secret' }, { path: '/search?q=hook' }, { path: '/search?q=secret&object=Lead&offset=1' }], closed: ({ bait, mail }) => [{ path: `/search?q=${bait}`, status: 200 }, { path: `/search?q=${q(mail)}`, status: 200 }, { path: `/search?q=${bait}&object=Lead`, status: 200 }] },
  { route: 'GET /search/suggest', need: 'in', own: false, plain: () => [{ path: '/search/suggest?q=secret' }, { path: '/search/suggest?q=file' }], closed: ({ bait }) => [{ path: `/search/suggest?q=${bait}`, status: 200 }] },

  // ------------------------------------------------ list views
  { route: 'GET /lists/:object', need: 'in', plain: () => LISTED.slice(0, 6).map((o) => ({ path: `/lists/${o}` })) },
  { route: 'POST /lists/:object', need: 'in', plain: () => [{ path: '/lists/Lead', body: { label: 'Mine', name: null, shared: false, body: { filterScope: 'Mine', columns: ['LastName'], filters: [], booleanFilter: null } } }] },
  { route: 'PUT /lists/:object/:name', need: 'in', own: false, closed: ({ view }) => [{ path: `/lists/Lead/${view}`, body: { label: 'Taken', shared: true, body: { filterScope: 'Everything', columns: ['LastName'], filters: [], booleanFilter: null } }, kind: 'mine' }] },
  { route: 'DELETE /lists/:object/:name', need: 'in', own: false, closed: ({ view }) => [{ path: `/lists/Lead/${view}`, kind: 'mine' }] },
  { route: 'POST /lists/:object/:name/pin', need: 'in', own: false, closed: ({ view }) => [{ path: `/lists/Lead/${view}/pin`, body: { pinned: true }, kind: 'mine' }] },
  {
    route: 'POST /lists/:object/:name/query', need: 'in', own: false,
    plain: ({ view }) => [{ path: `/lists/Lead/${view}/query`, body: {} }, { path: `/lists/Lead/${view}/query`, body: { search: 'secret', sort: [{ field: 'Company', direction: 'desc' }], offset: 1, limit: 1 } }],
    closed: ({ view }) => [{ path: `/lists/Lead/${view}/query`, body: {}, kind: 'mine' }],
  },
  {
    route: 'POST /intelligence/:object/query', need: 'in', own: false,
    plain: () => ['Lead', 'Contact', 'Account'].flatMap((o) => [{ path: `/intelligence/${o}/query`, body: {} }, { path: `/intelligence/${o}/query`, body: { important: true } }]),
    closed: ({ bait }) => [{ path: '/intelligence/Lead/query', body: { filters: [contains('Company', bait)] }, status: 200 }],
  },
  { route: 'PUT /intelligence/:object/:id/important', need: 'in', own: false, closed: ({ ids }) => [{ path: `/intelligence/Lead/${ids.lead}/important`, body: { important: true } }] },

  // ------------------------------------------------ activities, files, feed, notes, calendar, campaigns
  { route: 'GET /activities/:recordId', need: 'in', plain: ({ ids }) => [{ path: `/activities/${ids.lead}` }, { path: `/activities/${ids.account}` }], closed: ({ ids }) => [{ path: `/activities/${ids.lead}` }, { path: `/activities/${ids.opportunity}` }, { path: `/activities/${ids.boat}?before=1` }], own: false },
  {
    route: 'POST /emails', need: 'in', own: false,
    closed: ({ ids, mail }, me) => [
      { path: '/emails', body: { relatedTo: ids.lead, to: [mail], subject: 'Hello', html: 'Hello' } },
      ...[ids.version, ids.document].map((fileId) => ({ path: '/emails', body: { relatedTo: me.ids.lead, to: [me.mail], subject: 'With a file', html: 'x', attachments: [{ fileId }] } })),
    ],
  },
  { route: 'GET /email-templates', need: 'in', plain: () => [{ path: '/email-templates' }] },
  { route: 'POST /email-templates', need: 'in', plain: () => [{ path: '/email-templates', body: { name: 'A plain template', subject: 'x', html: 'x', shared: false } }] },
  { route: 'PUT /email-templates/:id', need: 'in', own: false, closed: ({ template }) => [{ path: `/email-templates/${template}`, body: { name: 'Taken', subject: 'x', html: 'x', shared: true, version: 1 }, kind: 'mine' }] },
  { route: 'DELETE /email-templates/:id', need: 'in', own: false, closed: ({ template }) => [{ path: `/email-templates/${template}`, kind: 'mine' }] },
  { route: 'GET /files', need: 'in', closed: ({ ids }) => [{ path: `/files?recordId=${ids.lead}` }] },
  { route: 'POST /files', need: 'in', own: false, closed: ({ ids }) => [{ path: '/files', file: { name: 'put.txt', content: 'Put on a record', fields: { recordId: ids.lead } } }] },
  { route: 'GET /files/:id/content', need: 'in', closed: ({ ids }) => [{ path: `/files/${ids.version}/content` }, { path: `/files/${ids.document}/content` }, { path: `/files/${ids.loose}/content`, kind: 'loose' }, { path: `/files/${ids.looseDocument}/content`, kind: 'loose' }] },
  { route: 'DELETE /files/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/files/${ids.version}` }, { path: `/files/${ids.document}` }, { path: `/files/${ids.loose}`, kind: 'loose' }, { path: `/files/${ids.looseDocument}`, kind: 'loose' }] },
  {
    route: 'GET /feed/:recordId', need: 'in', own: false,
    plain: ({ ids }) => [{ path: '/feed/all' }, { path: '/feed/all?sort=activity' }, { path: '/feed/all?q=secret' }, { path: '/feed/all?from=followed' }, { path: '/feed/all?show=polls' }, { path: '/feed/all?before=2027-01-01T00:00:00.000Z' }, { path: `/feed/${ids.lead}` }],
    closed: ({ ids }) => [{ path: `/feed/${ids.lead}` }],
  },
  { route: 'POST /feed/:recordId', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/${ids.lead}`, body: { html: 'I was here' } }] },
  { route: 'POST /feed/posts/:id/comments', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/posts/${ids.post}/comments`, body: { html: 'I was here' } }] },
  { route: 'POST /feed/posts/:id/like', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/posts/${ids.post}/like`, body: {} }] },
  { route: 'DELETE /feed/posts/:id/like', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/posts/${ids.post}/like` }] },
  { route: 'POST /feed/posts/:id/vote', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/posts/${ids.poll}/vote`, body: { choiceId: '1' } }] },
  { route: 'DELETE /feed/posts/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/feed/posts/${ids.post}` }] },
  { route: 'GET /following/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/following/${ids.lead}` }, { path: `/following/${ids.opportunity}` }] },
  { route: 'PUT /following/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/following/${ids.lead}`, body: {} }] },
  { route: 'DELETE /following/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/following/${ids.lead}`, status: 200 }] },
  { route: 'GET /favorites', need: 'in', plain: () => [{ path: '/favorites' }] },
  { route: 'PUT /favorites', need: 'in', own: false, closed: ({ ids }) => [{ path: '/favorites', body: { favorites: [{ id: 'g', label: 'A guess', kind: 'Lead', href: `/sales/r/Lead/${ids.lead}/view`, icon: '' }] }, status: 200 }] },
  { route: 'GET /notes', need: 'in', plain: () => [{ path: '/notes' }, { path: '/notes?list=all' }] },
  { route: 'GET /notes/pictures/:picture', need: 'in', own: false, plain: ({ ids }) => [{ path: `/notes/pictures/${ids.picture}` }], closed: ({ ids }) => [{ path: `/notes/pictures/${ids.picture}` }] },
  { route: 'GET /notes/:id', need: 'in', closed: ({ ids }) => [{ path: `/notes/${ids.note}` }, { path: `/notes/${ids.severalNote}` }] },
  { route: 'PUT /notes/:id/records', need: 'in', own: false, closed: ({ ids }, me) => [{ path: `/notes/${ids.note}/records`, body: { recordIds: [me.ids.lead] } }, { path: `/notes/${me.ids.note}/records`, body: { recordIds: [ids.lead] } }] },
  { route: 'PUT /notes/:id/shares', need: 'in', own: false, closed: ({ ids }) => [{ path: `/notes/${ids.note}/shares`, body: { people: [] } }, { path: `/notes/${ids.severalNote}/shares`, body: { people: [] } }] },
  { route: 'GET /notes/:id/versions', need: 'in', own: false, plain: ({ ids }) => [{ path: `/notes/${ids.note}/versions` }], closed: ({ ids }) => [{ path: `/notes/${ids.note}/versions` }] },
  // Version numbers go up over all notes, so the first few are tried.
  { route: 'GET /notes/:id/versions/:version', need: 'in', own: false, closed: ({ ids }) => Array.from({ length: 24 }, (_, i) => ({ path: `/notes/${ids.note}/versions/${i + 1}` })) },
  { route: 'POST /notes/:id/versions/:version/restore', need: 'in', own: false, closed: ({ ids }) => Array.from({ length: 24 }, (_, i) => ({ path: `/notes/${ids.note}/versions/${i + 1}/restore`, body: {} })) },
  { route: 'POST /notes/:id/pictures', need: 'in', own: false, closed: ({ ids }) => [{ path: `/notes/${ids.note}/pictures`, file: { name: 'x.png', content: `\x89PNG\r\n\x1a\n${'\x01'.repeat(40)}`, fields: {}, type: 'image/png' } }] },
  { route: 'GET /calendars', need: 'in', plain: () => [{ path: '/calendars' }] },
  { route: 'GET /calendars/items', need: 'in', plain: () => [{ path: `/calendars/items?from=${FAR.from}&to=${FAR.to}` }] },
  { route: 'PUT /calendars/settings', need: 'in', own: false, plain: () => [{ path: '/calendars/settings', body: { hidden: [] } }] },
  { route: 'POST /calendars', need: 'in', own: false, plain: () => [{ path: '/calendars', body: { name: 'Another', object: 'Lead', startField: 'CreatedDate', nameField: 'LastName' } }], closed: ({ view }) => [{ path: '/calendars', body: { name: 'By a list', object: 'Lead', startField: 'CreatedDate', nameField: 'LastName', list: view }, kind: 'mine' }] },
  { route: 'PUT /calendars/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/calendars/${ids.calendar}`, body: { name: 'Taken', object: 'Opportunity', startField: 'CloseDate', nameField: 'Name' }, kind: 'mine' }] },
  { route: 'DELETE /calendars/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/calendars/${ids.calendar}`, kind: 'mine' }] },
  {
    route: 'POST /campaigns/:id/members', need: 'in', own: false,
    closed: ({ ids }, me) => [{ path: `/campaigns/${ids.campaign}/members`, body: { object: 'Lead', ids: [me.ids.spare], status: 'Sent' } }, { path: `/campaigns/${me.ids.campaign}/members`, body: { object: 'Lead', ids: [ids.lead], status: 'Sent' }, status: 200 }],
  },
  { route: 'POST /campaigns/:id/members/status', need: 'in', own: false, closed: ({ ids }, me) => [{ path: `/campaigns/${ids.campaign}/members/status`, body: { memberIds: [ids.member], status: 'Responded' } }, { path: `/campaigns/${me.ids.campaign}/members/status`, body: { memberIds: [ids.member], status: 'Responded' } }] },
  { route: 'POST /campaigns/:id/members/remove', need: 'in', own: false, closed: ({ ids }, me) => [{ path: `/campaigns/${ids.campaign}/members/remove`, body: { memberIds: [ids.member] } }, { path: `/campaigns/${me.ids.campaign}/members/remove`, body: { memberIds: [me.ids.member, ids.member] } }] },
  { route: 'POST /actionable-lists/:id/members', need: 'in', own: false, closed: ({ ids }, me) => [{ path: `/actionable-lists/${ids.list}/members`, body: { ids: [me.ids.lead] } }, { path: `/actionable-lists/${me.ids.list}/members`, body: { ids: [ids.lead] }, status: 400 }] },

  // ------------------------------------------------ automations with screens
  // The names of automations that wait with a deletion, and the yes to them.
  { route: 'GET /flows/waiting', need: 'admin', plain: () => [{ path: '/flows/waiting' }] },
  { route: 'POST /flows/waiting', need: 'admin', plain: () => [false, true].map((goOn) => ({ path: '/flows/waiting', body: { id: 'none', confirmed: 1, goOn } })) },
  {
    route: 'POST /flows/:name/start', need: 'in', own: false,
    plain: ({ ids }) => [{ path: '/flows/Show_Leads/start', body: {} }, { path: '/flows/Look_At_Record/start', body: { recordId: ids.lead } }],
    // An automation that finds nothing goes on without a word, so these are answered; what they did is looked at in the database.
    closed: ({ ids }) => ['Look_At_Record', 'Change_Record', 'Delete_Record'].flatMap((name) => [{ path: `/flows/${name}/start`, body: { recordId: ids.lead }, status: 0 }, { path: `/flows/${name}/start`, body: { inputs: { recordId: ids.lead } }, status: 0 }]),
  },
  { route: 'POST /flows/runs/:runId/:step', need: 'in', own: false, closed: ({ ids }) => ['next', 'previous', 'refresh', 'finish'].map((step) => ({ path: `/flows/runs/${ids.run}/${step}`, body: { values: {} }, kind: 'mine' })) },

  // ------------------------------------------------ reports and dashboards
  { route: 'GET /reports', need: 'reports', plain: () => [{ path: '/reports' }] },
  {
    route: 'POST /reports/run', need: 'reports', own: false,
    plain: () => [{ path: '/reports/run', body: { name: 'Every_Lead' } }, { path: '/reports/run', body: { name: 'Every_Opportunity', sort: { field: 'Amount', direction: 'desc' } } }, { path: '/reports/run', body: { body: { name: 'Contacts', reportType: 'ContactList', format: 'Tabular', scope: 'organization', columns: [{ field: 'LastName' }, { field: 'Email' }], showDetails: true } } }],
    closed: ({ bait }) => [{ path: '/reports/run', body: { name: 'Every_Lead', filters: [contains('Company', bait)] }, status: 200 }],
  },
  { route: 'GET /reports/:name', need: 'reports', plain: () => ['Every_Lead', 'Every_Opportunity', 'Pipeline_by_Stage', 'Tasks_Due'].map((name) => ({ path: `/reports/${name}` })) },
  { route: 'GET /reports/:name/design', need: 'reports', plain: () => [{ path: '/reports/Every_Lead/design' }] },
  { route: 'POST /reports/:name/viewed', need: 'reports', plain: () => [{ path: '/reports/Every_Lead/viewed', body: {} }] },
  { route: 'GET /report-types/:name', need: 'reports', plain: () => [{ path: '/report-types/LeadList' }] },
  { route: 'GET /report-folders/:kind', need: 'reports', plain: () => [{ path: '/report-folders/report' }, { path: '/report-folders/dashboard' }] },
  { route: 'GET /dashboards', need: 'reports', plain: () => [{ path: '/dashboards' }] },
  { route: 'GET /dashboards/:name', need: 'reports', plain: () => [{ path: '/dashboards/All_Figures' }, { path: '/dashboards/Sales_Overview' }] },
  { route: 'POST /dashboards/:name/refresh', need: 'reports', plain: () => [{ path: '/dashboards/All_Figures/refresh', body: {} }] },
  { route: 'POST /dashboards/:name/viewed', need: 'reports', plain: () => [{ path: '/dashboards/All_Figures/viewed', body: {} }] },
  { route: 'GET /subscriptions', need: 'reports', plain: () => [{ path: '/subscriptions' }] },
  { route: 'GET /subscriptions/:kind/:name', need: 'reports', plain: () => [{ path: '/subscriptions/report/Every_Lead' }] },
  { route: 'PUT /subscriptions/:kind/:name', need: 'reports', plain: () => [{ path: '/subscriptions/report/Every_Lead', body: NOON }, { path: '/subscriptions/dashboard/All_Figures', body: NOON }] },
  { route: 'DELETE /subscriptions/:kind/:name', need: 'reports', plain: () => [{ path: '/subscriptions/report/Every_Opportunity' }] },

  // ------------------------------------------------ import and export
  { route: 'GET /data/imports', need: 'import', plain: () => [{ path: '/data/imports' }] },
  {
    route: 'POST /data/imports', need: 'import', plain: () => [{ path: '/data/imports', file: { name: 'plain.csv', content: 'Last Name,Company\r\nPlain,Plain', fields: { object: 'Lead' } } }],
  },
  { route: 'GET /data/imports/:id', need: 'import', closed: ({ ids }) => [{ path: `/data/imports/${ids.import}`, kind: 'mine' }] },
  { route: 'PUT /data/imports/:id/plan', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/plan`, body: { object: 'Lead', mode: 'insert', mapping }, kind: 'mine' }] },
  { route: 'POST /data/imports/:id/preview', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/preview`, body: {}, kind: 'mine' }] },
  { route: 'POST /data/imports/:id/run', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/run`, body: { confirmed: [] }, kind: 'mine' }] },
  { route: 'POST /data/imports/:id/undo', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/undo`, body: {}, kind: 'mine' }] },
  { route: 'POST /data/imports/:id/cancel', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/cancel`, body: {}, kind: 'mine' }] },
  { route: 'GET /data/imports/:id/results', need: 'import', own: false, closed: ({ ids }) => [{ path: `/data/imports/${ids.import}/results?which=all`, kind: 'mine' }] },
  { route: 'GET /data/import-fields/:object', need: 'import', plain: () => [{ path: '/data/import-fields/Lead' }] },
  { route: 'GET /data/import-maps', need: 'import', plain: () => [{ path: '/data/import-maps' }, { path: '/data/import-maps?object=Lead' }] },
  { route: 'PUT /data/import-maps', need: 'import', plain: ({ ids }) => [{ path: '/data/import-maps', body: { object: 'Lead', name: `Plain map ${ids.map}`, mapping } }] },
  // The mappings of an object belong to everybody who may import it.
  { route: 'DELETE /data/import-maps/:id', need: 'import', plain: ({ ids }) => [{ path: `/data/import-maps/${ids.map}` }] },
  { route: 'GET /data/exports', need: 'export', plain: () => [{ path: '/data/exports' }] },
  {
    route: 'POST /data/exports', need: 'export', own: false, plain: ({ view }) => [{ path: '/data/exports', body: { source: { list: { object: 'Lead', name: view } }, format: 'xlsx', columns: 'all' } }],
    // The list of somebody else is refused at once or in the file; the test of exports reads the files.
    closed: ({ view, ids }) => [{ path: '/data/exports', body: { source: { list: { object: 'Lead', name: view } }, format: 'csv', columns: 'visible' }, kind: 'mine', status: 0 }, { path: '/data/exports', body: { source: { object: 'Lead', spec: { fields: ['LastName'] } }, ids: [ids.lead], format: 'csv', columns: 'visible' }, status: 0 }],
  },
  { route: 'GET /data/exports/:id', need: 'export', closed: ({ ids }) => [{ path: `/data/exports/${ids.export}`, kind: 'mine' }], own: false },
  { route: 'GET /data/exports/:id/file', need: 'export', closed: ({ ids }) => [{ path: `/data/exports/${ids.export}/file`, kind: 'mine' }], own: false },
  { route: 'POST /data/exports/full', need: 'admin', plain: () => [{ path: '/data/exports/full', body: {} }] },
  { route: 'GET /data/export-schedule', need: 'admin', plain: () => [{ path: '/data/export-schedule' }] },
  { route: 'PUT /data/export-schedule', need: 'admin', plain: () => [{ path: '/data/export-schedule', body: { on: false, weekday: 1 } }] },

  // ------------------------------------------------ the App Builder
  { route: 'GET /builder/designs', need: 'builder', plain: () => [{ path: '/builder/designs?kind=listView&object=Lead' }, { path: '/builder/designs?kind=emailTemplate' }, { path: '/builder/designs?kind=flow' }] },
  { route: 'POST /builder/designs', need: 'builder', fits: [400], plain: () => [{ path: '/builder/designs', body: { kind: 'report', name: 'No_Such', label: 'No such', body: { reportType: 'Not_There' } } }] },
  { route: 'POST /builder/designs/check', need: 'builder', plain: () => [{ path: '/builder/designs/check', body: { kind: 'report', name: 'Every_Lead', label: 'x', body: {} } }] },
  {
    route: 'GET /builder/designs/:kind/:name', need: 'builder', own: false, plain: () => [{ path: '/builder/designs/report/Every_Lead' }, { path: '/builder/designs/dashboard/All_Figures?version=1' }],
    closed: ({ view, template }) => [{ path: `/builder/designs/listView/Lead.${view}`, kind: 'mine' }, { path: `/builder/designs/emailTemplate/${template}`, kind: 'mine' }],
  },
  { route: 'PUT /builder/designs/:kind/:name', need: 'builder', own: false, fits: [400, 404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}`, body: { label: 'x', body: {}, baseVersion: 1 } }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}`, body: { label: 'Taken', body: { filterScope: 'Everything', columns: ['LastName'] }, baseVersion: 1 }, kind: 'mine' }] },
  { route: 'POST /builder/designs/:kind/:name/activate', need: 'builder', own: false, fits: [404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}/activate`, body: { version: 1 } }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}/activate`, body: { version: null }, kind: 'mine' }] },
  { route: 'POST /builder/designs/:kind/:name/clone', need: 'builder', own: false, fits: [404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}/clone`, body: { name: 'A_Copy', label: 'A copy' } }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}/clone`, body: { name: 'Lead.A_Copy', label: 'A copy' }, kind: 'mine' }] },
  { route: 'POST /builder/designs/:kind/:name/rename', need: 'builder', own: false, fits: [404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}/rename`, body: { label: 'x' } }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}/rename`, body: { label: 'Taken' }, kind: 'mine' }] },
  { route: 'POST /builder/designs/:kind/:name/restore', need: 'builder', own: false, fits: [404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}/restore`, body: { version: 1 } }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}/restore`, body: { version: 1 }, kind: 'mine' }] },
  { route: 'DELETE /builder/designs/:kind/:name', need: 'builder', own: false, fits: [404], plain: () => [{ path: `/builder/designs/${NO_DESIGN}` }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}`, kind: 'mine' }] },
  { route: 'POST /builder/apps/:app/delete-check', need: 'builder', plain: () => [{ path: '/builder/apps/Harbor/delete-check', body: {} }] },
  { route: 'POST /builder/apps/:app/delete', need: 'builder', fits: [404], plain: () => [{ path: '/builder/apps/Not_There/delete', body: { parts: [] } }] },
  { route: 'GET /builder/designs/:kind/:name/versions', need: 'builder', own: false, plain: () => [{ path: '/builder/designs/report/Every_Lead/versions' }], closed: ({ view }) => [{ path: `/builder/designs/listView/Lead.${view}/versions`, kind: 'mine' }] },
  { route: 'GET /builder/uses', need: 'builder', plain: () => [{ path: '/builder/uses?kind=report&name=Every_Lead' }] },
  { route: 'POST /builder/uses/take-out', need: 'builder', fits: [200, 400, 404], plain: () => [{ path: '/builder/uses/take-out', body: { target: { kind: 'text', name: 'Not_There' }, from: [] } }] },
  { route: 'GET /builder/history', need: 'builder', plain: () => [{ path: '/builder/history' }, { path: '/builder/history?kind=listView' }, { path: '/builder/history?kind=emailTemplate' }, { path: '/builder/history?before=20' }] },
  { route: 'POST /builder/history/:id/restore', need: 'builder', fits: [400, 404], plain: () => [{ path: '/builder/history/999999999/restore', body: {} }] },
  { route: 'GET /builder/bin', need: 'builder', plain: () => [{ path: '/builder/bin' }, { path: '/builder/bin?kind=listView' }] },
  { route: 'POST /builder/bin/:id/restore', need: 'builder', fits: [400, 404], plain: () => [{ path: '/builder/bin/999999999/restore', body: {} }] },
  { route: 'POST /builder/bin/:id/erase', need: 'builder', fits: [400, 404], plain: () => [{ path: '/builder/bin/999999999/erase', body: {} }] },
  { route: 'POST /builder/objects', need: 'builder', fits: [400], plain: () => [{ path: '/builder/objects', body: { name: 'Lead', label: 'Lead', pluralLabel: 'Leads', nameField: { type: 'Text', label: 'Name' } } }] },
  { route: 'POST /builder/objects/:object/delete-check', need: 'builder', plain: () => [{ path: '/builder/objects/Boat__c/delete-check', body: {} }] },
  { route: 'POST /builder/fields/:object', need: 'builder', fits: [400], plain: () => [{ path: '/builder/fields/Lead', body: { name: 'Badge__c', label: 'Badge', body: { type: 'Text', length: 10 } } }] },
  { route: 'POST /builder/fields/:object/:name/preview-change', need: 'builder', plain: () => [{ path: '/builder/fields/Lead/Badge__c/preview-change', body: { body: { type: 'Number', precision: 5, scale: 0 } } }] },
  // It changes a value on every record, which is an admin's business in a team: whoever builds without seeing all records is held to those they may edit, or refused.
  { route: 'POST /builder/fields/:object/:name/replace-value', need: 'builder', fits: [200, 400, 403], plain: () => [{ path: '/builder/fields/Lead/Rating/replace-value', body: { from: 'Hot', to: 'Warm' } }] },
  { route: 'POST /builder/fields/:object/:name/delete-check', need: 'builder', plain: () => [{ path: '/builder/fields/Lead/Badge__c/delete-check', body: {} }] },
  { route: 'POST /builder/formula/check', need: 'builder', plain: () => [{ path: '/builder/formula/check', body: { object: 'Lead', source: 'LEN(LastName)', kind: 'formulaField', resultType: 'double' } }] },
  { route: 'GET /builder/formula/functions', need: 'builder', plain: () => [{ path: '/builder/formula/functions' }] },
  { route: 'POST /builder/pages/analyze', need: 'builder', fits: [200, 400], plain: () => [{ path: '/builder/pages/analyze', body: { type: 'HomePage', regions: [] } }] },
  { route: 'POST /builder/flows/validate', need: 'builder', plain: () => [{ path: '/builder/flows/validate', body: { name: 'Look_At_Record', label: 'x', body: {} } }] },
  {
    route: 'POST /builder/flows/debug', need: 'builder', own: false, plain: ({ ids }) => [{ path: '/builder/flows/debug', body: { name: 'Look_At_Record', recordId: ids.lead, rollback: true } }],
    closed: ({ ids }) => [{ path: '/builder/flows/debug', body: { name: 'Look_At_Record', recordId: ids.lead, rollback: true }, status: 0 }, { path: '/builder/flows/debug', body: { name: 'Change_Record', recordId: ids.lead, rollback: false }, status: 0 }],
  },
  { route: 'GET /builder/flows/actions', need: 'builder', plain: () => [{ path: '/builder/flows/actions' }] },
  { route: 'GET /builder/flows/runs', need: 'builder', plain: () => [{ path: '/builder/flows/runs' }] },
  { route: 'GET /builder/flows/triggers', need: 'builder', plain: () => [{ path: '/builder/flows/triggers?object=Lead' }] },
  { route: 'PUT /builder/flows/triggers', need: 'builder', fits: [200, 400], plain: () => [{ path: '/builder/flows/triggers', body: { object: 'Lead', changes: [] } }] },
  { route: 'GET /builder/health', need: 'builder', plain: () => [{ path: '/builder/health' }] },
  { route: 'POST /builder/dashboards/preview', need: 'builder', plain: (_, { dashboard }) => [{ path: '/builder/dashboards/preview', body: { body: dashboard } }] },
  { route: 'GET /builder/report-types', need: 'builder', plain: () => [{ path: '/builder/report-types' }] },
  { route: 'GET /builder/report-types/:name', need: 'builder', plain: () => [{ path: '/builder/report-types/LeadList' }] },
  { route: 'POST /builder/reports/validate', need: 'builder', plain: () => [{ path: '/builder/reports/validate', body: { kind: 'report', body: { reportType: 'LeadList' } } }] },

  // ------------------------------------------------ the team
  { route: 'GET /team/sessions', need: 'in', plain: () => [{ path: '/team/sessions' }] },
  { route: 'DELETE /team/sessions/:id', need: 'in', plain: () => [{ path: '/team/sessions/not-there' }], fits: [400, 404] },
  { route: 'DELETE /team/sessions', need: 'in', apart: 'It ends the other sessions of whoever asks; the tests of the door do that.' },
  { route: 'GET /team/names', need: 'in', plain: () => [{ path: '/team/names' }] },
  { route: 'GET /team/people', need: 'admin', plain: () => [{ path: '/team/people' }] },
  { route: 'POST /team/people', need: 'admin', fits: [400], plain: () => [{ path: '/team/people', body: { firstName: '', lastName: '', loginName: '', role: 'not-there' } }] },
  { route: 'PATCH /team/people/:id', need: 'admin', plain: (_, { users }) => [{ path: `/team/people/${users.b2}`, body: { title: 'Rep' } }] },
  { route: 'POST /team/people/:id/invite', need: 'admin', fits: [400, 404, 409], plain: ({ ids }) => [{ path: `/team/people/${ids.lead}/invite`, body: {} }] },
  { route: 'DELETE /team/people/:id/invite', need: 'admin', fits: [400, 404, 409], plain: ({ ids }, { users }) => [{ path: `/team/people/${ids.lead}/invite` }, { path: `/team/people/${users.b2}/invite` }] },
  { route: 'POST /team/people/:id/reset', need: 'admin', fits: [400, 404], plain: ({ ids }) => [{ path: `/team/people/${ids.lead}/reset`, body: { what: 'password' } }] },
  { route: 'GET /team/people/:id/closed-to/:to', need: 'admin', plain: (_, { users }) => [{ path: `/team/people/${users.b2}/closed-to/${users.a1}` }] },
  { route: 'POST /team/people/:id/off', need: 'admin', fits: [400, 404], plain: ({ ids }) => [{ path: `/team/people/${ids.lead}/off`, body: { giveTo: null } }] },
  { route: 'POST /team/people/:id/on', need: 'admin', fits: [400, 404], plain: ({ ids }) => [{ path: `/team/people/${ids.lead}/on`, body: {} }] },
  { route: 'GET /team/people/:id/sessions', need: 'admin', plain: (_, { users }) => [{ path: `/team/people/${users.b2}/sessions` }] },
  { route: 'GET /team/roles', need: 'admin', plain: () => [{ path: '/team/roles' }] },
  { route: 'PUT /team/roles/:id', need: 'admin', fits: [400, 404], plain: () => [{ path: '/team/roles/not-there', body: { objects: {}, program: {} } }] },
  { route: 'PUT /team/sharing/:object', need: 'admin', plain: () => [{ path: '/team/sharing/Lead', body: { sharing: 'private' } }] },
  {
    route: 'POST /team/give', need: 'in', own: false, fits: [200, 403], plain: () => [{ path: '/team/give', body: { object: 'Lead', ids: [], to: null } }].slice(0, 0),
    closed: ({ ids }, _me, { users }) => [{ path: '/team/give', body: { object: 'Lead', ids: [ids.lead], to: users.a1 }, status: 0 }, { path: '/team/give', body: { object: 'Boat__c', ids: [ids.boat], to: users.a1 }, status: 0 }],
  },
  { route: 'POST /team/give-in-turn', need: 'in', own: false, closed: ({ ids }) => [{ path: '/team/give-in-turn', body: { object: 'Lead', ids: [ids.lead] }, status: 0 }] },
  { route: 'GET /team/turns/:object', need: 'in', fits: [200, 403], plain: () => [{ path: '/team/turns/Lead' }] },
  { route: 'PUT /team/turns/:object', need: 'admin', plain: () => [{ path: '/team/turns/Lead', body: { people: [], newOnes: false } }] },
  { route: 'GET /team/log', need: 'admin', plain: () => [{ path: '/team/log' }, { path: '/team/log?limit=500' }] },
  { route: 'GET /team/ai-keys', need: 'in', plain: () => [{ path: '/team/ai-keys' }] },
  { route: 'POST /team/ai-keys', need: 'in', plain: (me, world) => [{ path: '/team/ai-keys', body: { label: 'Another key', ...(me.who !== 'nobody' && proofOf(world.server, world.passes[me.who])) } }] },
  { route: 'DELETE /team/ai-keys/:id', need: 'in', own: false, closed: ({ ids }) => [{ path: `/team/ai-keys/${ids.aiKey}`, kind: 'mine' }] },
  { route: 'GET /team/office', need: 'admin', plain: () => [{ path: '/team/office' }] },
  { route: 'PUT /team/office', need: 'admin', plain: () => [{ path: '/team/office', body: { keepAwake: false } }], fits: [200, 400, 409] },
  { route: 'GET /team/after-restore', need: 'admin', plain: () => [{ path: '/team/after-restore' }] },
  { route: 'POST /team/after-restore/seen', need: 'admin', plain: () => [{ path: '/team/after-restore/seen', body: { off: [] } }], fits: [409] },
  { route: 'GET /team/office/earlier', need: 'admin', plain: () => [{ path: '/team/office/earlier' }] },
  { route: 'POST /team/office/on', need: 'admin', plain: () => [{ path: '/team/office/on', body: { team: 'Taken', name: 'Taken', loginName: 'taken', password: 'A-long-made-up-password-1' } }], fits: [400, 409] },
  { route: 'POST /team/office/on/confirm', need: 'admin', plain: () => [{ path: '/team/office/on/confirm', body: { code: '000000' } }], fits: [400, 409] },
  { route: 'POST /team/office/on/finish', need: 'admin', plain: () => [{ path: '/team/office/on/finish', body: {} }], fits: [400, 409] },
  { route: 'POST /team/office/off', need: 'admin', plain: () => [{ path: '/team/office/off', body: { password: 'wrong', code: '000000' } }], fits: [400, 401, 403, 409, 429] },
  // What an admin says while sitting at the main computer itself. Through the door for the other computers these three are refused for
  // everybody, which the tests of the office hold. Here nothing waits for an answer, so the first two change nothing.
  { route: 'POST /team/office/here', need: 'admin', plain: () => [{ path: '/team/office/here', body: {} }], fits: [200, 400, 409] },
  { route: 'POST /team/office/network', need: 'admin', plain: () => [{ path: '/team/office/network', body: {} }], fits: [200, 400, 409] },
  { route: 'POST /team/office/new-connection', need: 'admin', plain: () => [{ path: '/team/office/new-connection', body: { password: 'wrong', code: '000000' } }], fits: [400, 401, 403, 409, 429] },
  // Whoever has a sign-in needs it for a second computer; it holds no secret of a person.
  { route: 'GET /team/office/connection', need: 'in', plain: () => [{ path: '/team/office/connection' }], fits: [200, 400, 403, 409] },
  { route: 'PUT /team/backup', need: 'admin', plain: () => [{ path: '/team/backup', body: { folder: null, hour: 3, keep: 7 } }], fits: [200, 400, 409] },
  { route: 'POST /team/backup/now', need: 'admin', plain: () => [{ path: '/team/backup/now', body: {} }], fits: [200, 400, 409] },
];

/**
 * Every address outside `allRoutes`. `open`: also a stranger gets an answer, with nothing of anybody in it. `step`: it
 * belongs to a step of signing in and says no to everybody who is not at that step.
 */
export const OUTSIDE: Readonly<Record<string, { readonly how: 'open' | 'step' | 'in' | 'token'; readonly body?: unknown }>> = {
  'GET /api/health': { how: 'open' },
  'POST /api/shutdown': { how: 'token', body: {} },
  'GET /api/team/state': { how: 'open' },
  'POST /api/team/sign-in': { how: 'step', body: { loginName: 'nobody.here', password: 'Not-the-password-1' } },
  'POST /api/team/second-step': { how: 'step', body: { code: '000000' } },
  'POST /api/team/sign-out': { how: 'open', body: {} },
  'PUT /api/team/password': { how: 'in', body: { old: 'Not-the-password-1', next: 'Not-the-password-2' } },
  'POST /api/team/invitation/look': { how: 'step', body: { token: 'not-a-token-that-was-given-out' } },
  'POST /api/team/invitation': { how: 'step', body: { token: 'not-a-token-that-was-given-out', password: 'Not-the-password-1' } },
  'POST /api/team/claim': { how: 'step', body: { code: 'not-the-code', team: 'Taken', name: 'Taken', loginName: 'taken', password: 'Not-the-password-1' } },
  'POST /api/team/authenticator': { how: 'step', body: {} },
  'POST /api/team/authenticator/confirm': { how: 'step', body: { code: '000000' } },
  'POST /api/team/recovery-codes': { how: 'in', body: { password: 'Not-the-password-1', code: '000000' } },
  'GET /api/this-computer': { how: 'in' },
};
