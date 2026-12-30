export interface PackageFacts { name: string; version: string; license?: string; author?: string | { name?: string } }
export function packagesOf(root: string, workspace: string): string[];
export function textWithoutFile(folder: string, pkg: PackageFacts): string;
export function noticeInside(folder: string, name: string): string[];
export function licenceTexts(root: string, inputs: string[]): string;
