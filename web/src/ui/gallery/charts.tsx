import { useState } from 'react';
import { BarChart, Card, CheckboxToggle, DASHBOARD_PALETTES, DonutChart, FunnelChart, GaugeChart, LineChart, MetricChart, PALETTES, ScatterChart, formatCurrency, threeRanges } from '..';

const MONTHS = ['July 2026', 'August 2026', 'September 2026', 'October 2026', 'November 2026', 'December 2026'];
const SERIES = [{ name: 'New', values: [12, 18, 9, 22, 30, 14] }, { name: 'Working', values: [8, 6, 14, 10, 12, 19] }, { name: 'Qualified', values: [3, 5, 4, 9, 7, 11] }];
const SLICES = [{ name: 'Prospecting', value: 42 }, { name: 'Proposal', value: 27 }, { name: 'Negotiation', value: 14 }, { name: 'Closed Won', value: 8 }];
const money = (n: number): string => formatCurrency(n);

export function ChartsPage() {
  const [table, setTable] = useState(false);
  const [pick, setPick] = useState('');
  const common = { asTable: table, showValues: true, onPick: (p: { category: string; series?: string }): void => setPick([p.category, p.series].filter(Boolean).join(' / ')) };
  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <CheckboxToggle label="Tables instead of charts" checked={table} onChange={setTable} /><output id="pick">{pick}</output>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 12 }}>
        {[
          <BarChart key="1" title="Leads by Month" categories={MONTHS} series={[SERIES[0]!]} valueLabel="Record Count" categoryLabel="Create Date" {...common} />,
          <BarChart key="2" title="Leads by Month and Status" direction="column" categories={MONTHS} series={SERIES} legend="bottom" {...common} />,
          <BarChart key="3" title="Stacked bar" stacked categories={MONTHS} series={SERIES} legend="bottom" {...common} />,
          <BarChart key="4" title="Stacked column" stacked direction="column" categories={MONTHS} series={SERIES} reference={{ value: 50, label: 'Goal' }} legend="bottom" {...common} />,
          <LineChart key="5" title="Line" categories={MONTHS} series={SERIES} legend="bottom" {...common} showValues={false} />,
          <DonutChart key="6" title="Opportunities by Stage" slices={SLICES} groupLabel="Stage" {...common} />,
          <FunnelChart key="7" title="Funnel" slices={SLICES} groupLabel="Stage" {...common} />,
          <ScatterChart key="8" title="Scatter" xLabel="Employees" yLabel="Order Value" formatFull={money} points={Array.from({ length: 24 }, (_, i) => ({ label: `Order ${i + 1}`, x: 20 + ((i * 37) % 200), y: 1e6 + ((i * 7919) % 90) * 1e5 }))} {...common} showValues={false} />,
          <GaugeChart key="9" title="Calls this week" value={67} min={0} max={100} ranges={threeRanges(33, 80, 100)} footer="Updated today" />,
          <MetricChart key="10" title="Pipeline" subtitle="All open" value={4320000} format={(n) => `$${(n / 1e6).toFixed(1)}M`} footer={<a href="#report">View Report (Open Pipeline)</a>} />,
          <BarChart key="11" title="Dark" theme="dark" direction="column" categories={MONTHS.slice(0, 3)} series={SERIES.map((s) => ({ ...s, values: s.values.slice(0, 3) }))} />,
          <DonutChart key="12" title="No data" slices={[]} />,
        ].map((c, i) => <Card key={i}>{c}</Card>)}
      </div>
      <Card title="Palettes">{DASHBOARD_PALETTES.map((p) => <div key={p.name} style={{ display: 'flex', alignItems: 'center' }}><span style={{ width: 160 }}>{p.label}</span>{PALETTES[p.name].map((c, i) => <i key={i}style={{ width: 24, height: 14, background: c }} />)}</div>)}</Card>
    </div>
  );
}
