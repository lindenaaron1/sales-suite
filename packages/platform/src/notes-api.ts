/**
 * The Notes tab. Title and body are saved through `/records/Note`, as everywhere; the rest of a note has these routes.
 *
 * GET /notes?list= -> NoteRow[] : what was opened last (`recent`), or all, the last changed first (`all`)
 * GET /notes/:id -> NoteView
 * PUT /notes/:id/records { recordIds } -> NoteView : all the records it is on
 * PUT /notes/:id/shares { people: [{ id, mayEdit }] } -> NoteView : all the people it is shared with; only its writer does this
 * GET /notes/:id/versions -> NoteVersion[] : newest first; the first one is the note as it is now.
 * GET /notes/:id/versions/:version -> NoteVersionView
 * POST /notes/:id/versions/:version/restore -> NoteView
 * POST /notes/:id/pictures (a file) -> NotePicture
 * GET /notes/pictures/:picture -> the picture
 */
export const NOTE_LISTS = ['recent', 'all'] as const;
export type NoteList = (typeof NOTE_LISTS)[number];
export const MOST_NOTE_RECORDS = 50;
export const MOST_PICTURE_BYTES = 5 * 1024 * 1024;

export interface NoteRow {
  readonly id: string;
  readonly title: string;
  /** Its first words. */
  readonly line: string;
  readonly modifiedAt: string;
}

export interface NoteRecord { readonly object: string; readonly id: string; readonly name: string }
/** Somebody a note is shared with. `mayEdit`: they change its words; without it they read. */
export interface NoteShare { readonly id: string; readonly name: string; readonly mayEdit: boolean }

export interface NoteView {
  readonly id: string;
  /** Goes along with a save as `lastModified`: a note that was changed since is then left alone. */
  readonly modifiedAt: string;
  readonly title: string;
  readonly body: string;
  readonly writer: string;
  readonly records: readonly NoteRecord[];
  /** Marked private: there only for its writer and the people it is shared with, also when it is on a record. A note on no record is that anyway. */
  readonly isPrivate: boolean;
  /** Whoever asks wrote it: only they share it and mark it. */
  readonly mine: boolean;
  /** Whoever asks may change its words. */
  readonly mayEdit: boolean;
  /** Whoever asks may put it on records and take it off. Not somebody who has it only because it was shared with them. */
  readonly mayMove: boolean;
  readonly mayDelete: boolean;
  readonly shares: readonly NoteShare[];
}

export interface NoteVersion { readonly id: string; readonly at: string; readonly by: string }
export interface NoteVersionView extends NoteVersion { readonly title: string; readonly body: string }

/** `src`: the address the note's text keeps. */
export interface NotePicture { readonly src: string }
