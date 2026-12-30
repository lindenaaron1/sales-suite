import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import type { ReportChart } from '../../../../../packages/platform/src/reports/result';
import { ChartView, distinct } from '../view/ChartView';

const chart = (categories: ReportChart['categories']): ReportChart => ({
  kind: 'bar', stacked: 'none', cumulative: false, title: null, subtitle: null, footer: null, categoryLabel: 'Account', seriesLabel: null, valueLabel: 'Record Count', valueType: 'number', categories,
  series: [{ name: '0', label: 'Record Count', values: categories.map((_, i) => i + 1), labels: categories.map((_, i) => String(i + 1)) }], total: { value: 3, label: '3' }, hiddenCategories: 0,
  show: { values: false, percentages: false, total: false }, legend: 'none', reference: null, palette: null, theme: null, link: null, report: null,
});

it('gives bars of the same name names of their own', () => {
  expect(distinct(['Acme', 'Zeta', 'Acme', 'Acme'])).toEqual(['Acme', 'Zeta', 'Acme (2)', 'Acme (3)']);
  expect(distinct(['Acme', 'Acme', 'Acme (2)'])).toEqual(['Acme', 'Acme (3)', 'Acme (2)']);
});

it('opens the bar that was pressed, and nothing for Others', () => {
  const onPick = vi.fn();
  // Without a browser the chart is asked for what it does with a press.
  const press = (categories: ReportChart['categories'], category: string): void => {
    let drawn: ReactElement<{ onPick: (p: { category: string }) => void }> | null = null;
    const Catch = () => { drawn = ChartView({ chart: chart(categories), onPick }) as typeof drawn; return null; };
    renderToStaticMarkup(<Catch />);
    drawn!.props.onPick({ category });
  };
  press([{ label: 'Acme', value: '001A' }, { label: 'Acme', value: '001B' }], 'Acme (2)');
  expect(onPick).toHaveBeenLastCalledWith({ label: 'Acme', value: '001B' });
  onPick.mockClear();
  press([{ label: 'Acme', value: '001A' }, { label: 'Others', value: null, rest: true }], 'Others');
  expect(onPick).not.toHaveBeenCalled();
});
