import { inTransaction } from '@sales-suite/platform/db';
import { BadInput } from '@sales-suite/app-builder';
import type { UploadedFile } from '../http/multipart.js';
import type { SalesCall } from '../http/route.js';

/** The whole file of one upload. */
const MOST_BYTES = 50 * 1024 * 1024;
const MOST_PARTS = 20;
const UPLOAD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface Waiting { readonly uploadId: string; readonly received: number; readonly parts: number }

/**
 * The file of an upload. One that is too large for a single request comes in parts: `uploadId` (a uuid the page makes),
 * `part` (from 1) and `parts` beside the file. Every part but the last to arrive is answered with what is there so far.
 */
export async function uploadedFile({ ctx, user, file, body }: SalesCall): Promise<UploadedFile | Waiting> {
  if (!file) throw new BadInput('Pick a file first.');
  if (!body.has('uploadId')) return file;
  const uploadId = body.text('uploadId', { max: 36 });
  if (!UPLOAD_ID.test(uploadId)) throw new BadInput('"uploadId" must be a uuid.');
  const parts = body.int('parts', { min: 1, max: MOST_PARTS });
  const part = body.int('part', { min: 1, max: parts });

  const upload = await inTransaction(ctx.db, async (tx): Promise<UploadedFile | Waiting | null> => {
    // Two parts that arrive together must not both think that the other one is missing.
    await tx.query('SELECT pg_advisory_xact_lock(4015512, hashtext($1))', [uploadId]);
    await tx.query("DELETE FROM crm_upload_parts WHERE at < $1::timestamptz - interval '1 day'", [ctx.now.toISOString()]);
    await tx.query('INSERT INTO crm_upload_parts (user_id, upload_id, part, bytes, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, upload_id, part) DO UPDATE SET bytes = excluded.bytes',
      [user.id, uploadId, part, file.bytes, ctx.now.toISOString()]);
    const { rows: [so] } = await tx.query<{ received: number; size: string }>(
      'SELECT count(*)::int AS received, COALESCE(sum(length(bytes)), 0)::text AS size FROM crm_upload_parts WHERE user_id = $1 AND upload_id = $2 AND part <= $3::int', [user.id, uploadId, parts]);
    if (Number(so!.size) > MOST_BYTES) {
      await tx.query('DELETE FROM crm_upload_parts WHERE user_id = $1 AND upload_id = $2', [user.id, uploadId]);
      return null;
    }
    if (so!.received < parts) return { uploadId, received: so!.received, parts };
    const { rows } = await tx.query<{ bytes: Uint8Array }>('SELECT bytes FROM crm_upload_parts WHERE user_id = $1 AND upload_id = $2 ORDER BY part', [user.id, uploadId]);
    await tx.query('DELETE FROM crm_upload_parts WHERE user_id = $1 AND upload_id = $2', [user.id, uploadId]);
    return { name: file.name, contentType: file.contentType, bytes: Buffer.concat(rows.map((r) => r.bytes)) };
  });
  // Only now: an error inside would bring the parts back.
  if (!upload) throw new BadInput('This file is larger than 50 MB.');
  return upload;
}

export const isWaiting = (upload: UploadedFile | Waiting): upload is Waiting => 'uploadId' in upload;
