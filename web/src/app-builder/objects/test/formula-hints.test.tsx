import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FormulaHints } from '../formula/FormulaHints';

const shown = (source: string): string => renderToStaticMarkup(<FormulaHints source={source} type={(path) => (path === '$Record.Probability' ? 'percent' : null)} choice={{ automation: true }} />);

it('says below the box how ^ and a percent field count, and nothing while there is nothing to say', () => {
  expect(shown('2*3^2')).toContain('2*3^2 is 36');
  expect(shown('{!$Record.Probability} + 10')).toContain('multiply it by 100');
  expect(shown('1 + 2')).toBe('');
});
