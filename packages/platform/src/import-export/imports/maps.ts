import type { ImportMap } from '../../api.js';
import type { RunContext } from '../../contracts.js';
import { DataError } from '../errors.js';
import { newId } from './store.js';

/** Column mappings kept by name ("Event list"), shared by everyone who may import. Only who saved one, or who may see all imports (`all`), changes it. */
export async function listMaps({ db, user }: RunContext, all: boolean, object?: string): Promise<ImportMap[]> {
  const { rows } = await db.query<ImportMap & { updated_by: string }>('SELECT id, object, name, mapping, updated_by FROM crm_import_maps WHERE $1::text IS NULL OR object = $1 ORDER BY lower(name)', [object ?? null]);
  return rows.map(({ updated_by, ...map }) => (all || updated_by === user.id ? map : { ...map, locked: true }));
}

/** Saves a mapping; the person's own one with the same name for the same object is replaced. One that belongs to somebody else stays theirs. */
export async function saveMap({ db, user, now }: RunContext, all: boolean, map: Omit<ImportMap, 'id'>): Promise<ImportMap> {
  const name = map.name.trim();
  if (name === '' || name.length > 80) throw new DataError('BAD_PLAN', 'Give the mapping a name of at most 80 characters.');
  const { rows } = await db.query<ImportMap>(
    `INSERT INTO crm_import_maps (id, object, name, mapping, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (object, lower(name)) DO UPDATE SET name = excluded.name, mapping = excluded.mapping, updated_at = excluded.updated_at
     WHERE $7::boolean OR crm_import_maps.updated_by = excluded.updated_by
     RETURNING id, object, name, mapping`, [newId(), map.object, name, JSON.stringify(map.mapping), user.id, now.toISOString(), all]);
  if (!rows[0]) throw new DataError('NOT_ALLOWED', `Another person saved the mapping "${name}". Give yours another name.`);
  return rows[0];
}

export async function removeMap({ db, user }: RunContext, all: boolean, id: string): Promise<void> {
  await db.query('DELETE FROM crm_import_maps WHERE id = $1 AND ($2::boolean OR updated_by = $3)', [id, all, user.id]);
  const { rows } = await db.query('SELECT 1 FROM crm_import_maps WHERE id = $1', [id]);
  if (rows.length > 0) throw new DataError('NOT_ALLOWED', 'Another person saved this mapping, so only that person can delete it.');
}
