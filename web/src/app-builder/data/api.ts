import { useMemo } from 'react';
import type {
  ExportRequest, ExportSchedule, ExportView, ImportFieldsView, ImportMap, ImportPlan, ImportPreviewRow, ImportView,
} from '../../../../packages/platform/src/api';
import { fileFrom, uploadInParts, withQuery, type FileContent, type Method, type Transport } from '../../sales/api/client';
import { useCrm } from '../../sales/api/context';

export type { ExportRequest, ExportSchedule, ExportView, FileContent, ImportFieldsView, ImportMap, ImportPlan, ImportPreviewRow, ImportView };
export type Mapping = ImportPlan['mapping'];
export type WhichRows = 'all' | 'succeeded' | 'failed';

/** What the person knows better than the program about a CSV file. Left out, the server finds it out. */
export interface ReadChoice {
  readonly encoding: string | null;
  readonly separator: string | null;
}

export interface JobRun {
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly ok: boolean | null;
  readonly error: string | null;
  readonly counts: Readonly<Record<string, number>>;
}
/** The part of `GET /builder/health` that tells how a scheduled job is doing. */
export interface JobView {
  readonly job: string;
  readonly schedule: string;
  readonly ok: boolean;
  readonly runs: readonly JobRun[];
}

const seg = encodeURIComponent;

export function createDataApi(send: Transport) {
  const call = async <T>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path, ...(body !== undefined && { body }) })).data as T;
  const one = (id: string, then = ''): string => `/data/imports/${seg(id)}${then}`;
  return {
    imports: () => call<readonly ImportView[]>('GET', '/data/imports'),
    upload: (file: File, object: string, { encoding, separator }: ReadChoice) =>
      uploadInParts<ImportView>(send, '/data/imports', file, { object, ...(encoding && { encoding }), ...(separator && { separator }) }),
    /** With an object, the columns come with the fields suggested for it. */
    import: (id: string, object?: string | null) => call<ImportView>('GET', withQuery(one(id), { object })),
    plan: (id: string, plan: ImportPlan) => call<ImportView>('PUT', one(id, '/plan'), plan),
    preview: (id: string) => call<ImportView>('POST', one(id, '/preview'), {}),
    run: (id: string, confirmed: readonly string[]) => call<ImportView>('POST', one(id, '/run'), { confirmed }),
    undo: (id: string) => call<ImportView>('POST', one(id, '/undo'), {}),
    cancel: (id: string) => call<ImportView>('POST', one(id, '/cancel'), {}),
    results: (id: string, which: WhichRows) => fileFrom(send, withQuery(one(id, '/results'), { which })),
    importFields: (object: string) => call<ImportFieldsView>('GET', `/data/import-fields/${seg(object)}`),
    maps: (object: string) => call<readonly ImportMap[]>('GET', withQuery('/data/import-maps', { object })),
    saveMap: (map: Omit<ImportMap, 'id'>) => call<ImportMap>('PUT', '/data/import-maps', map),
    removeMap: (id: string) => call<void>('DELETE', `/data/import-maps/${seg(id)}`),

    exports: () => call<readonly ExportView[]>('GET', '/data/exports'),
    export: (id: string) => call<ExportView>('GET', `/data/exports/${seg(id)}`),
    startExport: (request: ExportRequest) => call<ExportView>('POST', '/data/exports', request),
    startFullExport: () => call<ExportView>('POST', '/data/exports/full', {}),
    exportFile: (id: string) => fileFrom(send, `/data/exports/${seg(id)}/file`),
    exportSchedule: () => call<ExportSchedule>('GET', '/data/export-schedule'),
    saveExportSchedule: (schedule: ExportSchedule) => call<ExportSchedule>('PUT', '/data/export-schedule', schedule),

    /** Only for people with the App Builder. */
    job: async (name: string) => (await call<{ readonly jobs: readonly JobView[] }>('GET', '/builder/health')).jobs.find((j) => j.job === name) ?? null,
  };
}
export type DataApi = ReturnType<typeof createDataApi>;

/** Works in the Builder and in Sales: both have a `CrmProvider`. */
export function useDataApi(): DataApi {
  const { send } = useCrm();
  return useMemo(() => createDataApi(send), [send]);
}

/** Saves a file on the person's computer. A large one comes as an address that works for five minutes. */
export function saveFile(content: FileContent, name: string): void {
  const url = content instanceof Blob ? URL.createObjectURL(content) : content.url;
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  if (content instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
