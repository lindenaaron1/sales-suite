import { useMemo } from 'react';
import type { NoteList, NotePicture, NoteRow, NoteShare, NoteVersion, NoteVersionView, NoteView } from '../../../../packages/platform/src/notes-api.js';
import type { Method } from '../api/client';
import { useCrm } from '../api/context';

export interface NoteCalls {
  readonly list: (list: NoteList) => Promise<readonly NoteRow[]>;
  readonly open: (id: string) => Promise<NoteView>;
  readonly putOn: (id: string, recordIds: readonly string[]) => Promise<NoteView>;
  /** All the people it is shared with; only its writer may. */
  readonly share: (id: string, people: readonly Pick<NoteShare, 'id' | 'mayEdit'>[]) => Promise<NoteView>;
  readonly versions: (id: string) => Promise<readonly NoteVersion[]>;
  readonly version: (id: string, version: string) => Promise<NoteVersionView>;
  readonly restore: (id: string, version: string) => Promise<NoteView>;
  readonly addPicture: (id: string, file: File) => Promise<NotePicture>;
  /** By the address a note's text has. */
  readonly picture: (src: string) => Promise<Blob>;
}

export function useNoteCalls(): NoteCalls {
  const { send } = useCrm();
  return useMemo(() => {
    const ask = async <T,>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path: `/notes${path}`, ...(body !== undefined && { body }) })).data as T;
    return {
      list: (list) => ask('GET', `?list=${list}`),
      open: (id) => ask('GET', `/${id}`),
      putOn: (id, recordIds) => ask('PUT', `/${id}/records`, { recordIds }),
      share: (id, people) => ask('PUT', `/${id}/shares`, { people: people.map(({ id: person, mayEdit }) => ({ id: person, mayEdit })) }),
      versions: (id) => ask('GET', `/${id}/versions`),
      version: (id, version) => ask('GET', `/${id}/versions/${version}`),
      restore: (id, version) => ask('POST', `/${id}/versions/${version}/restore`),
      addPicture: async (id, file) => {
        const form = new FormData();
        form.set('file', file, file.name);
        return (await send({ method: 'POST', path: `/notes/${id}/pictures`, form })).data as NotePicture;
      },
      picture: async (src) => (await send({ method: 'GET', path: src.replace(/^\/api\/crm/, ''), file: true })).data as Blob,
    };
  }, [send]);
}
