import { randomUUID } from 'node:crypto';
import { MOST_PICTURE_BYTES, type NotePicture } from '@sales-suite/platform/notes-api';
import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import { FileAnswer, type SalesCall } from '../http/route.js';
import { mustChange } from './notes.js';
import { NOTE } from './save-hook.js';

/** What the first bytes say; the name and the type that were sent can say anything. */
export function pictureType(bytes: Buffer): string | null {
  const starts = (text: string, at = 0): boolean => bytes.subarray(at, at + text.length).toString('latin1') === text;
  if (starts('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts('\xff\xd8\xff')) return 'image/jpeg';
  if (starts('GIF87a') || starts('GIF89a')) return 'image/gif';
  if (starts('RIFF') && starts('WEBP', 8)) return 'image/webp';
  return null;
}

export async function addPicture(call: SalesCall, noteId: string): Promise<NotePicture> {
  const { core, ctx, file, user } = call;
  if (!file) throw new BadInput('Pick a picture first.');
  if (file.bytes.byteLength > MOST_PICTURE_BYTES) throw new BadInput('This picture is larger than 5 MB.');
  const type = pictureType(file.bytes);
  if (!type) throw new BadInput('A note takes PNG, JPEG, GIF and WebP pictures.');
  await mustChange(call, noteId);
  const id = randomUUID();
  await core.storage.put(`files/${id}`, file.bytes);
  await ctx.db.query('INSERT INTO crm_note_pictures (id, note_id, content_type, name, size, user_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [id, noteId, type, file.name.slice(0, 255), file.bytes.byteLength, user.id, ctx.now.toISOString()]);
  return { src: `/api/crm/notes/pictures/${id}` };
}

export async function openPicture({ core, ctx, params }: SalesCall): Promise<FileAnswer> {
  const id = params.text('picture', { max: 36 });
  const { rows: [row] } = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    ? await ctx.db.query<{ note_id: string; content_type: string; name: string }>('SELECT note_id, content_type, name FROM crm_note_pictures WHERE id = $1', [id]) : { rows: [] };
  if (!row || !(await core.platform.records.get(ctx, NOTE, row.note_id, ['Id']))) throw notFound('This picture');
  const bytes = await core.storage.get(`files/${id}`);
  if (!bytes) throw new Refusal(404, 'The content of this picture is missing.');
  return new FileAnswer(bytes, row.content_type, row.name, 'inline');
}
