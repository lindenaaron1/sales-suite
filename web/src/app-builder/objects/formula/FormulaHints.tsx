import { InlineAlert } from '../../../ui';
import { formulaHints } from '../../engine';

type Hints = typeof formulaHints;

/** What a formula that is written correctly may still get wrong, below the box while it is written. */
export function FormulaHints({ source, type, choice }: { readonly source: string; readonly type: Parameters<Hints>[1]; readonly choice?: Parameters<Hints>[2] }) {
  return <>{formulaHints(source, type, choice).map((hint) => <InlineAlert key={hint} variant="info">{hint}</InlineAlert>)}</>;
}
