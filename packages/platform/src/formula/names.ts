import { parseFormula } from './parser.js';
import type { Ast } from './types.js';

/** Every name in a formula, as it is written there: `City`, `$User.Title`, `Get_Lead.Status`. Null when the text is no formula. */
export function formulaNames(source: string): string[] | null {
  const { ast } = parseFormula(source);
  if (!ast) return null;
  const names = new Set<string>();
  // Not by calls: a formula with many terms is a tree as deep as it has terms.
  const open: Ast[] = [ast];
  for (let node = open.pop(); node; node = open.pop()) {
    if (node.kind === 'field') names.add(node.path);
    else if (node.kind === 'call') open.push(...node.args);
    else if (node.kind === 'binary') open.push(node.left, node.right);
    else if (node.kind === 'unary') open.push(node.arg);
  }
  return [...names];
}
