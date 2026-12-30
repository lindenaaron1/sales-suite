import { randomUUID } from 'node:crypto';
import type { RunContext } from '@sales-suite/platform';
import type { CrmFile } from '@sales-suite/platform/api';
import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import type { UploadedFile } from '../http/multipart.js';
import { objectOfId } from '../records/defaults.js';

/** A file is three kinds of records: the document, its versions with the bytes, and the records it is on. */

/** The server writes these records itself, in the person's name; nobody may write a storage key. */
const own = ({ core, user, ctx }: SalesCall, tx: RunContext = ctx): RunContext => core.platform.context(user, 'job', tx.db);

export async function mustOpen(call: SalesCall, recordId: string): Promise<string> {
  const object = await objectOfId(call, recordId);
  if (!object || !(await call.views.find(object, recordId, ['Id']))) throw notFound('This record');
  return object;
}

export async function filesOf(call: SalesCall, recordId: string): Promise<readonly CrmFile[]> {
  await mustOpen(call, recordId);
  const links = await call.views.query({ object: 'ContentDocumentLink', fields: ['ContentDocumentId'], filters: [{ field: 'LinkedEntityId', operator: 'equals', value: recordId }], limit: 500 });
  const documents = links.records.map((l) => String(l.values['ContentDocumentId']));
  return documents.length === 0 ? [] : versions(call, documents);
}

async function versions({ views }: SalesCall, documents: readonly string[]): Promise<readonly CrmFile[]> {
  const { records } = await views.query({
    object: 'ContentVersion', fields: ['ContentDocumentId', 'PathOnClient', 'ContentSize', 'CreatedDate', 'CreatedById'],
    filters: [{ field: 'ContentDocumentId', operator: 'in', value: [...documents] }, { field: 'IsLatest', operator: 'equals', value: true }], sort: [{ field: 'CreatedDate', direction: 'desc' }], limit: 500,
  });
  return records.map(({ id, values, display }) => ({
    id, documentId: String(values['ContentDocumentId']), name: String(values['PathOnClient'] ?? 'File'), bytes: Number(values['ContentSize'] ?? 0),
    createdAt: String(values['CreatedDate']), createdBy: display['CreatedById'] ?? '',
  }));
}

export async function addFile(call: SalesCall, file: UploadedFile, recordId: string | null): Promise<CrmFile> {
  const { core, user } = call;
  if (file.bytes.byteLength === 0) throw new BadInput('This file is empty.');
  if (recordId) {
    const object = await mustOpen(call, recordId);
    if (!(await call.views.schemas.field('ContentDocumentLink', 'LinkedEntityId'))?.referenceTo?.includes(object)) throw new BadInput('A file can\'t be put on this record.');
    // The records below are written as the server, so the question is asked here.
    if (!(await core.gate.within(call.ctx, object, [recordId], 'edit')).has(recordId)) throw new Refusal(403, "You can't add a file to a record that you can't change.");
  }
  const key = `files/${randomUUID()}`;
  await core.storage.put(key, file.bytes);

  const dot = file.name.lastIndexOf('.');
  const extension = dot > 0 ? file.name.slice(dot + 1).toLowerCase().slice(0, 20) : '';
  const about = { FileExtension: extension, ContentSize: file.bytes.byteLength };
  const { records } = core.platform;
  const document = await records.transaction(own(call), async (tx) => {
    const { id } = await records.create(tx, 'ContentDocument', { Title: dot > 0 ? file.name.slice(0, dot) : file.name, FileType: extension.toUpperCase() || 'UNKNOWN', ...about, OwnerId: user.id });
    const version = await records.create(tx, 'ContentVersion', {
      Title: file.name, ContentDocumentId: id, VersionNumber: 1, IsLatest: true, PathOnClient: file.name, ContentType: file.contentType, StorageKey: key, ...about,
    });
    await records.update(tx, 'ContentDocument', id, { LatestPublishedVersionId: version.id });
    if (recordId) await records.create(tx, 'ContentDocumentLink', { ContentDocumentId: id, LinkedEntityId: recordId, ShareType: 'V' });
    return id;
  });
  return (await versions(call, [document]))[0]!;
}

export interface StoredFile { readonly key: string; readonly name: string; readonly contentType: string; readonly bytes: Uint8Array; readonly documentId: string }

/** By the id of a version or of its document. A file that is out of the person's reach is not there. */
export async function openFile(call: SalesCall, id: string): Promise<StoredFile> {
  const isDocument = (await objectOfId(call, id)) === 'ContentDocument';
  const { records } = await call.core.platform.records.query(await call.core.gate.asPerson(own(call)), {
    object: 'ContentVersion', fields: ['ContentDocumentId', 'PathOnClient', 'ContentType', 'StorageKey'], limit: 1,
    filters: isDocument ? [{ field: 'ContentDocumentId', operator: 'equals', value: id }, { field: 'IsLatest', operator: 'equals', value: true }] : [{ field: 'Id', operator: 'equals', value: id }],
  });
  const values = records[0]?.values;
  if (!values) throw notFound('This file');
  const bytes = await call.core.storage.get(String(values['StorageKey']));
  if (!bytes) throw new Refusal(404, 'The content of this file is missing.');
  const text = (name: string): string => String(values[name] ?? '');
  return { key: text('StorageKey'), name: text('PathOnClient') || 'File', contentType: text('ContentType') || 'application/octet-stream', bytes, documentId: text('ContentDocumentId') };
}

/** To the recycle bin. The bytes stay, so that the file can come back. */
export async function removeFile(call: SalesCall, id: string): Promise<void> {
  const { documentId } = await openFile(call, id);
  if (!(await call.core.gate.within(call.ctx, 'ContentDocument', [documentId], 'delete')).has(documentId)) throw new Refusal(403, "You can't delete this file. Its maker can, and whoever may change every record it is on.");
  await call.core.platform.records.remove(own(call), 'ContentDocument', documentId);
}
