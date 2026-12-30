export type ClassValue = string | false | null | undefined;

/** Joins class names, leaving out the empty ones. */
export const cx = (...parts: ClassValue[]): string => parts.filter(Boolean).join(' ');
