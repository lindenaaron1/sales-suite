import { functionSpec } from './functions/registry.js';
import { parseFormula } from './parser.js';
import type { Ast } from './types.js';

export interface HtmlUse {
  /** It calls a function that gives HTML: a link, a picture or a line break. */
  readonly calls: boolean;
  /** The fields it names. One that is an HTML formula makes this formula HTML too. */
  readonly paths: readonly string[];
}

/** What decides whether a formula's text is HTML, by the rule of `bind.ts` but without knowing the fields. */
export function htmlUse(source: string): HtmlUse {
  const { ast } = parseFormula(source);
  const paths = new Set<string>();
  let calls = false;
  const visit = (node: Ast): void => {
    switch (node.kind) {
      case 'field': paths.add(node.path); break;
      case 'call':
        calls ||= functionSpec(node.name)?.html === true;
        node.args.forEach(visit);
        break;
      case 'binary': visit(node.left); visit(node.right); break;
      case 'unary': visit(node.arg); break;
    }
  };
  if (ast) visit(ast);
  return { calls, paths: [...paths] };
}
