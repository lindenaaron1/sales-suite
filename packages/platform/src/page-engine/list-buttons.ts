import type { ObjectDef } from '../contracts.js';

/** The buttons above an object's lists until somebody saves its List View Button Layout: the same for every object. */
export const listButtonsAtFirst = (_object: Pick<ObjectDef, 'name'>): readonly string[] => ['New', 'Import'];
