import { routesFor, type SalesCall } from '../http/route.js';
import { listNotes, openNote, putOnRecords, shareNote } from '../notes/notes.js';
import { addPicture, openPicture } from '../notes/pictures.js';
import { openVersion, restoreVersion, versionsOf } from '../notes/versions.js';

const note = ({ params }: SalesCall): string => params.id('id');
const version = ({ params }: SalesCall): number => params.int('version', { min: 1, max: Number.MAX_SAFE_INTEGER });

/** The shapes are in the platform's `notes-api.ts`. */
export const noteRoutes = routesFor('page', [
  { method: 'GET', path: '/notes', need: 'in', run: listNotes },
  { method: 'GET', path: '/notes/pictures/:picture', need: 'in', run: openPicture },
  { method: 'GET', path: '/notes/:id', need: 'in', run: (call) => openNote(call, note(call)) },
  { method: 'PUT', path: '/notes/:id/records', need: 'in', run: (call) => putOnRecords(call, note(call)) },
  { method: 'PUT', path: '/notes/:id/shares', need: 'in', run: (call) => shareNote(call, note(call)) },
  { method: 'GET', path: '/notes/:id/versions', need: 'in', run: (call) => versionsOf(call, note(call)) },
  { method: 'GET', path: '/notes/:id/versions/:version', need: 'in', run: (call) => openVersion(call, note(call), version(call)) },
  { method: 'POST', path: '/notes/:id/versions/:version/restore', need: 'in', run: (call) => restoreVersion(call, note(call), version(call)) },
  { method: 'POST', path: '/notes/:id/pictures', need: 'in', upload: true, run: (call) => addPicture(call, note(call)) },
]);
