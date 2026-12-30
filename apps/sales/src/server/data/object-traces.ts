import type { DesignKind, Json, ObjectHook } from '@sales-suite/platform';
import { tabsOf } from '../core/own-settings.js';
import { forgetErasedNotes } from '../notes/versions.js';

/** A person's own set-up of a list with another name for a field. The name they gave a chart stays. */
function renamedIn(value: Json, from: string, to: string): Json {
  if (Array.isArray(value)) return value.map((one) => renamedIn(one, from, to));
  if (typeof value !== 'object' || value === null) return value === from ? to : value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key === from ? to : key, key === 'name' ? one : renamedIn(one, from, to)]));
}

/** Imports and exports that are being worked on. */
const AT_WORK = ['previewing', 'backing-up', 'running', 'undoing'];

/** `/apps/Rooms/r/Room__c/…`: a page inside an app. */
const IN_APP = "split_part(i->>'href', '/', 2) = 'apps' AND split_part(i->>'href', '/', 3) = $1";

/** These are no designs. Without a name only their label is shown. */
const byLabel = (label: string, places: readonly string[] = []) => ({ id: label, kind: 'setting' as DesignKind, name: '', label, places });

/**
 * What the program keeps about an object and its records beside the designs and the records themselves: calendars, recent
 * items, favorites, a person's own set-up of lists and tabs, notices, imports and automations that wait.
 */
export const objectTraces: ObjectHook = {
  async uses({ db, user }, object) {
    const { rows: calendars } = await db.query<{ name: string }>('SELECT name FROM crm_calendars WHERE lower(object) = lower($1) AND user_id = $2 ORDER BY 1', [object, user.id]);
    const { rows: imports } = await db.query('SELECT 1 FROM crm_imports WHERE lower(object) = lower($1) AND status = ANY($2::text[]) LIMIT 1', [object, AT_WORK]);
    const { rows: exports } = await db.query("SELECT 1 FROM crm_exports WHERE status = 'running' AND (kind = 'full' OR strpos(lower(request::text), lower($1)) > 0) LIMIT 1", [object]);
    return [
      ...calendars.map((c) => `Your calendar "${c.name}"`),
      ...(imports.length > 0 ? ['An import into this object that is not finished'] : []), ...(exports.length > 0 ? ['An export that is not finished'] : []),
    ].map((label) => byLabel(label));
  },

  async fieldUses({ db, user }, { object, name }) {
    const { rows } = await db.query<{ name: string; start: boolean; until: boolean | null; shown: boolean }>(
      `SELECT name, lower(start_field) = lower($2) AS start, lower(end_field) = lower($2) AS until, lower(name_field) = lower($2) AS shown
       FROM crm_calendars WHERE lower(object) = lower($1) AND user_id = $3 AND lower($2) IN (lower(start_field), lower(end_field), lower(name_field)) ORDER BY 1`, [object, name, user.id]);
    return rows.map((c) => byLabel(`Your calendar "${c.name}"`, [...(c.start ? ['Start'] : []), ...(c.until ? ['End'] : []), ...(c.shown ? ['Name'] : [])]));
  },

  // A calendar keeps the names of its fields, and so do saved import mappings and a person's own sort, column widths, charts and board of a list.
  async fieldRenamed({ db }, { object, from, to }) {
    await db.query(
      `UPDATE crm_import_maps m SET mapping = (SELECT jsonb_agg(CASE WHEN lower(i->>'field') = lower($2) THEN i || jsonb_build_object('field', $3::text) ELSE i END ORDER BY n) FROM jsonb_array_elements(m.mapping) WITH ORDINALITY e(i, n))
       WHERE lower(object) = lower($1) AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.mapping) i WHERE lower(i->>'field') = lower($2))`, [object, from, to]);
    const { rows } = await db.query<{ user_id: string; key: string; value: Json }>('SELECT user_id, key, value FROM crm_own_settings WHERE key ~* $1 AND strpos(value::text, $2) > 0 FOR UPDATE', [`^list-(sort|widths|charts|kanban):${object}(/|$)`, JSON.stringify(from)]);
    for (const { user_id, key, value } of rows) await db.query('UPDATE crm_own_settings SET value = $3::jsonb WHERE user_id = $1 AND key = $2', [user_id, key, JSON.stringify(renamedIn(value, from, to))]);
    for (const column of ['start_field', 'end_field', 'name_field']) await db.query(`UPDATE crm_calendars SET ${column} = $3 WHERE lower(object) = lower($1) AND lower(${column}) = lower($2)`, [object, from, to]);
  },

  /** Another app may get the name, and the addresses lead nowhere. */
  async appErased({ db }, app) {
    await db.query('UPDATE team_people SET apps = array_remove(apps, $1) WHERE $1 = ANY(apps)', [app]);
    await db.query('DELETE FROM crm_own_settings WHERE key = $1', [tabsOf(app)]);
    await db.query("DELETE FROM crm_notices WHERE split_part(href, '/', 2) = 'apps' AND split_part(href, '/', 3) = $1", [app]);
    await db.query(
      `UPDATE crm_favorites f SET items = (SELECT COALESCE(jsonb_agg(i ORDER BY n), '[]') FROM jsonb_array_elements(f.items) WITH ORDINALITY e(i, n) WHERE NOT (${IN_APP}))
       WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(f.items) i WHERE ${IN_APP})`, [app]);
  },

  async erased({ db, now }, { name, keyPrefix }) {
    // A later object of the same name begins like every new one, as far as the team is concerned.
    for (const table of ['team_sharing', 'team_turns']) await db.query(`DELETE FROM ${table} WHERE object = lower($1)`, [name]);
    await db.query("UPDATE team_roles SET rights = rights #- ARRAY['objects', lower($1)] WHERE rights->'objects' ? lower($1)", [name]);
    for (const table of ['crm_recent', 'crm_list_prefs', 'crm_calendars', 'crm_import_maps', 'crm_flow_jobs']) await db.query(`DELETE FROM ${table} WHERE lower(object) = lower($1)`, [name]);
    for (const [table, column] of [['crm_note_records', 'record_id'], ['crm_not_sent', 'record_id'], ['crm_flow_jobs', 'record_id'], ['crm_flow_paths_run', 'record_id']]) await db.query(`DELETE FROM ${table} WHERE ${column} LIKE $1 || '%'`, [keyPrefix]);
    await db.query("UPDATE crm_flow_failures SET record_id = NULL WHERE record_id LIKE $1 || '%'", [keyPrefix]);
    await db.query('DELETE FROM crm_import_rows r USING crm_imports i WHERE i.id = r.import_id AND lower(i.object) = lower($1)', [name]);

    // The daily job deletes the files of exports that are over.
    await db.query("UPDATE crm_exports SET expires_at = $2 WHERE status = 'done' AND expires_at > $2 AND lower(coalesce(request->'source'->>'object', request->'source'->'list'->>'object')) = lower($1)", [name, now.toISOString()]);

    // An address of the object, its records or its tab: `/sales/o/Room__c/list`.
    const address = `/${name}([/?#]|$)`;
    await db.query('DELETE FROM crm_notices WHERE href ~* $1', [address]);
    await db.query(
      `UPDATE crm_favorites f SET items = (SELECT COALESCE(jsonb_agg(i ORDER BY n), '[]') FROM jsonb_array_elements(f.items) WITH ORDINALITY e(i, n) WHERE i->>'href' !~* $1)
       WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(f.items) i WHERE i->>'href' ~* $1)`, [address]);
    await db.query('DELETE FROM crm_own_settings WHERE key ~* $1', [`^list-[a-z]+:${name}(/|$)`]);
    await db.query(
      `UPDATE crm_own_settings s SET value = (SELECT COALESCE(jsonb_agg(i ORDER BY n), '[]') FROM jsonb_array_elements(s.value) WITH ORDINALITY e(i, n) WHERE i->>'tab' IS DISTINCT FROM $1)
       WHERE jsonb_typeof(value) = 'array' AND value @> jsonb_build_array(jsonb_build_object('tab', $1::text))`, [name]);

    await forgetErasedNotes(db);
    for (const table of ['crm_feed_likes', 'crm_feed_polls', 'crm_feed_votes']) await db.query(`DELETE FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM o_feeditem f WHERE f.id = t.item_id)`);
  },
};
