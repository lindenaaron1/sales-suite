import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { fieldNamed } from '../api/context';

/** These fields of an activity are shown under other words than their labels; a label changed in the Builder is used as it is. */
const FORM: Readonly<Record<string, readonly [label: string, shown: string]>> = { 'Event.Description': ['Description', 'Comments'] };
const TIMELINE: Readonly<Record<string, readonly [label: string, shown: string]>> = {
  'Task.Description': ['Comments', 'Description'], 'EmailMessage.FromAddress': ['From', 'From Address'], 'EmailMessage.ToAddress': ['To', 'To Address'],
};

function labelOf(words: typeof FORM, describe: DescribeView | null, object: string, name: string): string {
  const label = fieldNamed(describe, name)?.label;
  const [usual, shown] = words[`${object}.${name}`] ?? [];
  return shown !== undefined && (label === undefined || label === usual) ? shown : label ?? name;
}
export const formLabel = (describe: DescribeView, name: string): string => labelOf(FORM, describe, describe.name, name);
/** A call shows its Comments under that word, any other task under "Description". */
export const timelineLabel = (describe: DescribeView | null, object: string, name: string, isCall: boolean): string => labelOf(isCall ? {} : TIMELINE, describe, object, name);
