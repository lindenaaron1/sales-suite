import type { FlowScreenField } from './metadata.js';
import { partInput, type PartOutputs, type ScreenPart } from './screen-part.js';
import type { Scope } from './scope.js';

export const UPLOAD_COMPONENT = 'forceContent:fileUpload';

export const UPLOAD_OUTPUTS = [
  { name: 'contentDocIds', label: 'Content Document IDs' }, { name: 'uploadedFileNames', label: 'Uploaded File Names' }, { name: 'contentVersionIds', label: 'Content Version IDs' },
] as const;

/** Of one screen; each file has its own limit when it is uploaded. */
export const MOST_FILES = 25;
export const TOO_MANY_FILES = `Upload no more than ${MOST_FILES} files.`;
const NONE: PartOutputs = { contentDocIds: [], uploadedFileNames: [], contentVersionIds: [] };

interface Uploaded { readonly document: string; readonly version: string; readonly name: string }

/** `.pdf, .png` as the endings it names; empty when every file is good. */
export const endingsOf = (accept: string): string[] => accept.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean).map((e) => (e.startsWith('.') ? e : `.${e}`));

/** Why a file isn't one of the accepted ones; null when it is. The browser asks the same before it uploads anything. */
export function wrongFormat(name: string, accept: string): string | null {
  const endings = endingsOf(accept);
  return endings.length === 0 || endings.some((e) => name.toLowerCase().endsWith(e)) ? null : `${name} can't be used here. Accepted formats: ${endings.join(', ')}.`;
}

/** A file this person uploaded. Someone else's file is not taken, also when its id is known. */
async function uploaded(scope: Scope, id: string): Promise<Uploaded | null> {
  const { records } = scope.run.deps;
  const { ctx } = scope.run;
  if (!/^[A-Za-z0-9]{15,18}$/.test(id) || scope.program.deps.catalog.ofId(id)?.def.name !== 'ContentDocument') return null;
  const document = await records.get(ctx, 'ContentDocument', id, ['Title', 'CreatedById', 'LatestPublishedVersionId']);
  const version = document?.values['LatestPublishedVersionId'];
  if (!document || document.values['CreatedById'] !== ctx.user.id || !version) return null;
  const latest = await records.get(ctx, 'ContentVersion', String(version), ['PathOnClient']);
  return { document: document.id, version: String(version), name: String(latest?.values['PathOnClient'] ?? document.values['Title'] ?? '') };
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const text = (field: FlowScreenField, name: string, scope: Scope): string => String(scope.given(partInput(field, name)) ?? '');

/**
 * Files go to the app's file store the moment they are chosen, through its own upload with its checks and limits.
 * The screen only learns which ones they are.
 */
export const uploadPart: ScreenPart = {
  extension: UPLOAD_COMPONENT, outputs: UPLOAD_OUTPUTS,
  outputType: (_, name) => (UPLOAD_OUTPUTS.some((o) => o.name === name) ? { type: 'string', collection: true } : null),
  problems: (field, { catalog }) => [
    ...(partInput(field, 'label') ? [] : [`${field.name}: enter a File Upload Label.`]),
    ...(catalog.find('ContentDocument') ? [] : [`${field.name}: there is no place to keep files.`]),
  ],
  start: () => NONE,
  take: async (field, answer, scope) => {
    const ids = [...new Set(list(answer['contentDocIds']))];
    const files = (await Promise.all(ids.slice(0, MOST_FILES).map((id) => uploaded(scope, id)))).filter((f): f is Uploaded => f !== null);
    const outputs = { contentDocIds: files.map((f) => f.document), uploadedFileNames: files.map((f) => f.name), contentVersionIds: files.map((f) => f.version) };
    if (ids.length > MOST_FILES) return { outputs, problem: TOO_MANY_FILES };
    if (files.length < ids.length) return { outputs, problem: 'A file wasn\'t uploaded. Upload it again.' };
    if (files.length > 1 && scope.given(partInput(field, 'multiple')) !== true) return { outputs, problem: 'Upload only one file.' };
    const accept = text(field, 'accept', scope);
    const problem = files.map((f) => wrongFormat(f.name, accept)).find((p) => p !== null);
    return problem ? { outputs, problem } : { outputs };
  },
  isEmpty: (outputs) => list(outputs['contentDocIds']).length === 0,
  shown: (field, outputs, scope) => ({
    label: text(field, 'label', scope), accept: endingsOf(text(field, 'accept', scope)).join(','), multiple: scope.given(partInput(field, 'multiple')) === true,
    required: scope.given(partInput(field, 'required')) === true, disabled: scope.given(partInput(field, 'disabled')) === true,
    recordId: text(field, 'recordId', scope) || null, contentDocIds: list(outputs['contentDocIds']), uploadedFileNames: list(outputs['uploadedFileNames']),
    // An upload is kept at once, which a run that undoes its changes could not undo.
    rehearsal: scope.run.rehearsal,
  }),
};
