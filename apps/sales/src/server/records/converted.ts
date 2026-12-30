import type { FilterItem } from '@sales-suite/platform';

/** A converted lead leaves the lists, the search and the lookups. Its own address still opens it. */
export const withoutConverted = (object: string): readonly FilterItem[] => (object === 'Lead' ? [{ field: 'IsConverted', operator: 'equals', value: false }] : []);
