import type { AddResult } from './calls';

export const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "2 leads were added to Spring Mailing." and what happened to the others. */
export function addedWords(result: AddResult, one: string, many: string, campaign: string): { readonly variant: 'success' | 'warning' | 'info'; readonly title: string; readonly message?: string } {
  const { added, already, changed, refused } = result;
  const was = (n: number): string => (n === 1 ? 'was' : 'were');
  const more = [
    ...(already ? [`${counted(already, one, many)} ${was(already)} in the campaign already.`] : []),
    ...(changed ? [`${counted(changed, one, many)} in the campaign already got the new status.`] : []),
    ...(refused.length ? [`${counted(refused.length, one, many)} could not be added: ${refused[0]!.message}`] : []),
  ].join(' ');
  return {
    variant: refused.length ? 'warning' : added || changed ? 'success' : 'info',
    title: `${added ? counted(added, one, many) : `No ${many}`} ${was(added)} added to ${campaign}.`, ...(more && { message: more }),
  };
}
