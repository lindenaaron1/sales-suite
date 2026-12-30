import type { StoredTable } from '@sales-suite/platform/import-export';

type Column = StoredTable['columns'][number];
const id = (label: string, sql: string): Column => ({ label, type: 'id', sql });
const text = (label: string, sql: string): Column => ({ label, type: 'string', sql });
const html = (label: string, sql: string): Column => ({ label, type: 'richtext', sql });
const number = (label: string, sql: string): Column => ({ label, type: 'int', sql });
const box = (label: string, sql: string): Column => ({ label, type: 'boolean', sql });
const moment = (label: string, sql: string): Column => ({ label, type: 'datetime', sql });

/** Like the records themselves, what belongs to one in the recycle bin is left out. */
const ofNote = (table: string): string => `${table} t JOIN o_note n ON n.id = t.note_id AND NOT n.isdeleted`;
const ofPost = (table: string): string => `${table} t JOIN o_feeditem f ON f.id = t.item_id AND NOT f.isdeleted`;

/** What the program keeps beside the objects and nobody could rebuild from them. */
export const FULL_TABLES: readonly StoredTable[] = [
  {
    name: 'NoteVersion', from: ofNote('crm_note_versions'), key: [{ sql: 't.id', type: 'bigint' }],
    columns: [
      number('Id', 't.id'), id('NoteId', 't.note_id'), text('Title', 't.title'), html('Body', 't.body'), id('CreatedById', 't.user_id'),
      moment('StartedDate', 't.started_at'), moment('CreatedDate', 't.at'), box('Closed', 't.closed'),
    ],
  },
  {
    // Only notes on several records: the one record of any other note is its ParentId.
    name: 'NoteRecord', from: ofNote('crm_note_records'), key: [{ sql: 't.note_id', type: 'text' }, { sql: 't.record_id', type: 'text' }],
    columns: [id('NoteId', 't.note_id'), id('RecordId', 't.record_id')],
  },
  {
    name: 'NoteShare', from: ofNote('crm_note_shares'), key: [{ sql: 't.note_id', type: 'text' }, { sql: 't.user_id', type: 'text' }],
    columns: [id('NoteId', 't.note_id'), id('UserId', 't.user_id'), box('MayEdit', 't.may_edit')],
  },
  {
    name: 'NotePicture', from: ofNote('crm_note_pictures'), key: [{ sql: 't.id::text', type: 'text' }],
    columns: [text('Id', 't.id::text'), id('NoteId', 't.note_id'), text('Name', 't.name'), text('ContentType', 't.content_type'), number('ContentSize', 't.size'), id('CreatedById', 't.user_id'), moment('CreatedDate', 't.at')],
  },
  {
    name: 'FeedLike', from: ofPost('crm_feed_likes'), key: [{ sql: 't.item_id', type: 'text' }, { sql: 't.user_id', type: 'text' }],
    columns: [id('FeedItemId', 't.item_id'), id('UserId', 't.user_id'), moment('CreatedDate', 't.at')],
  },
  {
    name: 'FeedPollChoice', from: ofPost('crm_feed_polls'), key: [{ sql: 't.item_id', type: 'text' }, { sql: 't.choice', type: 'integer' }],
    columns: [id('FeedItemId', 't.item_id'), number('Choice', 't.choice'), text('Label', 't.label')],
  },
  {
    name: 'FeedPollVote', from: ofPost('crm_feed_votes'), key: [{ sql: 't.item_id', type: 'text' }, { sql: 't.user_id', type: 'text' }],
    columns: [id('FeedItemId', 't.item_id'), id('UserId', 't.user_id'), number('Choice', 't.choice')],
  },
  {
    name: 'Calendar', from: 'crm_calendars t', key: [{ sql: 't.id', type: 'bigint' }],
    columns: [
      number('Id', 't.id'), id('UserId', 't.user_id'), text('Name', 't.name'), text('Object', 't.object'), text('StartField', 't.start_field'), text('EndField', 't.end_field'), text('ListView', 't.list_name'),
      text('NameField', 't.name_field'), text('Color', 't.color'),
    ],
  },
  {
    // E-mails that were written down. This program sends none.
    name: 'WrittenEmail', from: 'crm_not_sent t', key: [{ sql: 't.id', type: 'bigint' }],
    columns: [
      number('Id', 't.id'), moment('CreatedDate', 't.at'), text('Origin', 't.origin'), text('Source', 't.source'), id('RecordId', 't.record_id'), text('To', "array_to_string(t.to_addresses, '; ')"),
      text('Cc', "array_to_string(t.cc_addresses, '; ')"), text('Bcc', "array_to_string(t.bcc_addresses, '; ')"), text('Subject', 't.subject'), text('Text', 't.text'), text('Attachments', "array_to_string(t.attachments, '; ')"),
    ],
  },
  {
    name: 'Favorite', from: 'crm_favorites t CROSS JOIN LATERAL jsonb_array_elements(t.items) WITH ORDINALITY AS f (item, place)', key: [{ sql: 't.user_id', type: 'text' }, { sql: 'f.place', type: 'bigint' }],
    columns: [id('UserId', 't.user_id'), number('Position', 'f.place'), text('Label', "f.item->>'label'"), text('Kind', "f.item->>'kind'"), text('Address', "f.item->>'href'"), text('Icon', "f.item->>'icon'"), text('Key', "f.item->>'id'")],
  },
];
