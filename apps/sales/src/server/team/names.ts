import type { Platform, RunContext } from '@sales-suite/platform';

const AT_ONCE = 500;

/**
 * The names of people as the program writes them, by the id of their User record. `server`: a context of the server's
 * own, because everybody may know who works here, whatever else is closed to them.
 */
export async function peopleNames(platform: Pick<Platform, 'records'>, server: RunContext, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const asked = [...new Set(ids)];
  for (let at = 0; at < asked.length; at += AT_ONCE) {
    const { records } = await platform.records.query(server, {
      object: 'User', fields: ['Name'], filters: [{ field: 'Id', operator: 'in', value: asked.slice(at, at + AT_ONCE) }], limit: AT_ONCE, withTotal: false,
    });
    for (const record of records) names.set(record.id, String(record.values['Name'] ?? ''));
  }
  return names;
}
